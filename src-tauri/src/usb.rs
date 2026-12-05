//! USB transport for Robocol: reach a Control Hub over a USB cable, the way
//! REV Hardware Client reaches the hub's web page.
//!
//! adb can only forward TCP, while Robocol is UDP. So we push a tiny relay
//! (relay/src/com/ftcds/UsbRelay.java, prebuilt as resources/usb-relay.dex) to
//! the hub, run it with app_process, `adb forward` a local TCP port to it, and
//! carry each datagram as a `[u16 big-endian length][payload]` frame.
//!
//! The hub's web servers (RC console / FTC Dashboard / Panels) are forwarded too.

use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Shutdown, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use crate::robocol::PacketEvent;
use crate::HUB_ADDRESS;

const RELAY_DEX: &[u8] = include_bytes!("../resources/usb-relay.dex");
const RELAY_CLASS: &str = "com.ftcds.UsbRelay";
const RELAY_REMOTE_PATH: &str = "/data/local/tmp/ftcds-usb-relay.dex";
const RELAY_TCP_PORT: u16 = 20885;
const POLL_INTERVAL: Duration = Duration::from_secs(2);

/// 8080 RC console / FTC Dashboard page, 8000 Dashboard websocket,
/// 8001 Panels page, 8002 Panels websocket. Pages open their websocket on
/// `location.hostname:<fixed port>`, so each is forwarded to the same local
/// port number whenever that port is free.
const HUB_WEB_PORTS: [u16; 4] = [8080, 8000, 8001, 8002];

#[derive(Clone, Serialize, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UsbStatus {
    /// "no-adb" | "searching" | "connecting" | "connected"
    pub state: &'static str,
    pub serial: Option<String>,
    pub model: Option<String>,
    pub error: Option<String>,
    /// hub port -> local port
    pub web_ports: BTreeMap<u16, u16>,
}

impl UsbStatus {
    fn new(state: &'static str) -> Self {
        Self { state, serial: None, model: None, error: None, web_ports: BTreeMap::new() }
    }
}

struct Link {
    serial: String,
    relay: Option<Child>,
    writer: Option<TcpStream>,
    local_port: Option<u16>,
    web_ports: BTreeMap<u16, u16>,
}

pub struct UsbTransport {
    app: AppHandle,
    adb: Mutex<Option<PathBuf>>,
    link: Mutex<Option<Link>>,
    status: Mutex<UsbStatus>,
    connected: AtomicBool,
    /// bumped on every (dis)connect so stale reader threads can't tear down a newer link
    generation: AtomicU64,
    stopped: AtomicBool,
}

impl UsbTransport {
    pub fn start(app: AppHandle) -> Arc<Self> {
        let this = Arc::new(Self {
            app,
            adb: Mutex::new(None),
            link: Mutex::new(None),
            status: Mutex::new(UsbStatus::new("searching")),
            connected: AtomicBool::new(false),
            generation: AtomicU64::new(0),
            stopped: AtomicBool::new(false),
        });

        let worker = this.clone();
        std::thread::Builder::new()
            .name("usb-transport".into())
            .spawn(move || {
                while !worker.stopped.load(Ordering::Relaxed) {
                    worker.tick();
                    std::thread::sleep(POLL_INTERVAL);
                }
            })
            .expect("spawn USB thread");

        this
    }

    pub fn is_connected(&self) -> bool {
        self.connected.load(Ordering::Relaxed)
    }

    pub fn status(&self) -> UsbStatus {
        self.status.lock().unwrap().clone()
    }

    pub fn stop(&self) {
        self.stopped.store(true, Ordering::Relaxed);
        self.teardown();
    }

    pub fn send(self: &Arc<Self>, packet: &[u8]) {
        if packet.len() > u16::MAX as usize {
            return;
        }
        let mut frame = Vec::with_capacity(2 + packet.len());
        frame.extend_from_slice(&(packet.len() as u16).to_be_bytes());
        frame.extend_from_slice(packet);

        let failed = {
            let mut link = self.link.lock().unwrap();
            match link.as_mut().and_then(|l| l.writer.as_mut()) {
                Some(writer) => writer.write_all(&frame).is_err(),
                None => false,
            }
        };
        if failed {
            self.lost(self.generation.load(Ordering::SeqCst), "connection closed");
        }
    }

    fn set_status(&self, status: UsbStatus) {
        let changed = {
            let mut current = self.status.lock().unwrap();
            let changed = *current != status;
            *current = status.clone();
            changed
        };
        if changed {
            eprintln!("[usb] {status:?}");
            let _ = self.app.emit("usb-status", status);
        }
    }

    fn tick(self: &Arc<Self>) {
        let result = if self.is_connected() { self.check_still_attached() } else { self.try_connect() };

        if let Err(error) = result {
            self.teardown();
            let state = if self.adb.lock().unwrap().is_some() { "searching" } else { "no-adb" };
            self.set_status(UsbStatus { error: Some(error), ..UsbStatus::new(state) });
        }
    }

    fn adb(&self) -> Result<PathBuf, String> {
        let mut adb = self.adb.lock().unwrap();
        if adb.is_none() {
            *adb = find_adb();
            if let Some(path) = adb.as_ref() {
                // start the server up front, with no pipes attached: a server spawned by a
                // later command would inherit that command's stdout and keep it open
                let _ = adb_command(path).arg("start-server")
                    .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null())
                    .status();
            }
        }
        adb.clone().ok_or_else(|| "adb not found".to_string())
    }

    fn check_still_attached(self: &Arc<Self>) -> Result<(), String> {
        let adb = self.adb()?;
        let serial = self.link.lock().unwrap().as_ref().map(|l| l.serial.clone());
        let devices = list_devices(&adb)?;
        if !devices.iter().any(|d| Some(&d.0) == serial.as_ref()) {
            self.teardown();
            self.set_status(UsbStatus::new("searching"));
        }
        Ok(())
    }

    fn try_connect(self: &Arc<Self>) -> Result<(), String> {
        let adb = match self.adb() {
            Ok(adb) => adb,
            Err(_) => {
                self.set_status(UsbStatus::new("no-adb"));
                return Ok(());
            }
        };

        let devices = list_devices(&adb)?;
        // Control Hubs report model "Control_Hub_v1_0"; prefer those over phones etc.
        let device = devices.iter()
            .find(|(_, model)| model.to_lowercase().contains("control_hub"))
            .or_else(|| devices.iter().find(|(_, model)| {
                let m = model.to_lowercase();
                m.contains("rev") || m.contains("ftc")
            }));

        let Some((serial, model)) = device.cloned() else {
            self.set_status(UsbStatus::new("searching"));
            return Ok(());
        };

        self.set_status(UsbStatus {
            serial: Some(serial.clone()),
            model: Some(model.clone()),
            ..UsbStatus::new("connecting")
        });

        let adb_s = |args: &[&str]| {
            let mut full = vec!["-s", serial.as_str()];
            full.extend_from_slice(args);
            run(&adb, &full, Duration::from_secs(15))
        };

        let staged = std::env::temp_dir().join("ftcds-usb-relay.dex");
        std::fs::write(&staged, RELAY_DEX).map_err(|e| format!("stage relay: {e}"))?;
        adb_s(&["push", &staged.to_string_lossy(), RELAY_REMOTE_PATH])?;

        // an old relay (e.g. from a crashed session) would still own 127.0.0.1:20884
        let _ = adb_s(&["shell", &format!("pkill -f {RELAY_CLASS}; true")]);

        let generation = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
        *self.link.lock().unwrap() = Some(Link {
            serial: serial.clone(),
            relay: None,
            writer: None,
            local_port: None,
            web_ports: BTreeMap::new(),
        });

        let relay = self.start_relay(&adb, &serial, generation)?;
        if let Some(link) = self.link.lock().unwrap().as_mut() {
            link.relay = Some(relay);
        }

        let out = adb_s(&["forward", "tcp:0", &format!("tcp:{RELAY_TCP_PORT}")])?;
        let local_port: u16 = out.trim().parse().map_err(|_| format!("adb forward failed: {out}"))?;

        let stream = TcpStream::connect(("127.0.0.1", local_port)).map_err(|e| format!("connect tunnel: {e}"))?;
        stream.set_nodelay(true).ok();
        let reader = stream.try_clone().map_err(|e| e.to_string())?;

        let mut web_ports = BTreeMap::new();
        for port in HUB_WEB_PORTS {
            if adb_s(&["forward", &format!("tcp:{port}"), &format!("tcp:{port}")]).is_ok() {
                web_ports.insert(port, port);
            } else if let Ok(out) = adb_s(&["forward", "tcp:0", &format!("tcp:{port}")]) {
                // local port taken by something else; any free port still serves the page itself
                if let Ok(local) = out.trim().parse() {
                    web_ports.insert(port, local);
                }
            }
        }

        if let Some(link) = self.link.lock().unwrap().as_mut() {
            link.writer = Some(stream);
            link.local_port = Some(local_port);
            link.web_ports = web_ports.clone();
        }

        self.spawn_reader(reader, generation);
        self.connected.store(true, Ordering::SeqCst);
        self.set_status(UsbStatus {
            serial: Some(serial),
            model: Some(model),
            web_ports,
            ..UsbStatus::new("connected")
        });

        Ok(())
    }

    fn start_relay(self: &Arc<Self>, adb: &PathBuf, serial: &str, generation: u64) -> Result<Child, String> {
        let mut child = adb_command(adb)
            .args(["-s", serial, "shell",
                &format!("CLASSPATH={RELAY_REMOTE_PATH} exec app_process /system/bin {RELAY_CLASS} {RELAY_TCP_PORT}")])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("start relay: {e}"))?;

        let stdout = child.stdout.take().unwrap();
        let (ready_tx, ready_rx) = mpsc::channel::<String>();
        let this = self.clone();

        // keeps draining the relay's output for as long as it runs; EOF means it exited
        std::thread::spawn(move || {
            let mut ready_tx = Some(ready_tx);
            let mut output = String::new();
            for line in BufReader::new(stdout).lines() {
                let Ok(line) = line else { break };
                output.push_str(&line);
                output.push('\n');
                if line.starts_with("READY") {
                    if let Some(tx) = ready_tx.take() { let _ = tx.send(String::new()); }
                }
            }
            if let Some(tx) = ready_tx.take() {
                let _ = tx.send(format!("relay exited: {}", output.trim()));
            } else {
                this.lost(generation, "relay exited");
            }
        });

        match ready_rx.recv_timeout(Duration::from_secs(8)) {
            Ok(err) if err.is_empty() => Ok(child),
            Ok(err) => { let _ = child.kill(); Err(err) }
            Err(_) => { let _ = child.kill(); Err("relay did not start".into()) }
        }
    }

    fn spawn_reader(self: &Arc<Self>, mut stream: TcpStream, generation: u64) {
        let this = self.clone();
        std::thread::spawn(move || {
            let mut header = [0u8; 2];
            let mut buf = vec![0u8; 65535];
            loop {
                if stream.read_exact(&mut header).is_err() { break; }
                let len = u16::from_be_bytes(header) as usize;
                if stream.read_exact(&mut buf[..len]).is_err() { break; }
                let _ = this.app.emit("robocol-packet", PacketEvent {
                    data: buf[..len].to_vec(),
                    from: HUB_ADDRESS.to_string(),
                });
            }
            this.lost(generation, "connection closed");
        });
    }

    /// The tunnel for `generation` broke (relay died, socket closed, cable pulled).
    fn lost(&self, generation: u64, reason: &str) {
        if generation != self.generation.load(Ordering::SeqCst) || !self.is_connected() {
            return;
        }
        self.teardown();
        self.set_status(UsbStatus { error: Some(reason.into()), ..UsbStatus::new("searching") });
    }

    fn teardown(&self) {
        self.connected.store(false, Ordering::SeqCst);
        self.generation.fetch_add(1, Ordering::SeqCst);

        let Some(mut link) = self.link.lock().unwrap().take() else { return };

        if let Some(writer) = link.writer.take() {
            let _ = writer.shutdown(Shutdown::Both);
        }
        if let Some(mut relay) = link.relay.take() {
            let _ = relay.kill();
            let _ = relay.wait();
        }

        let Some(adb) = self.adb.lock().unwrap().clone() else { return };
        let serial = link.serial.clone();
        let mut forwards: Vec<u16> = link.web_ports.values().copied().collect();
        forwards.extend(link.local_port);

        // cleanup on the device can be slow (or hang if the cable is gone); don't block on it
        let cleanup = move || {
            for port in forwards {
                let _ = run(&adb, &["-s", &serial, "forward", "--remove", &format!("tcp:{port}")], Duration::from_secs(3));
            }
            let _ = run(&adb, &["-s", &serial, "shell", &format!("pkill -f {RELAY_CLASS}; true")], Duration::from_secs(3));
        };
        if self.stopped.load(Ordering::Relaxed) {
            cleanup(); // app is quitting: finish before the process exits
        } else {
            std::thread::spawn(cleanup);
        }
    }
}

#[tauri::command]
pub fn usb_status(state: State<'_, Arc<UsbTransport>>) -> UsbStatus {
    state.status()
}

/// An adb invocation that never flashes a console window on Windows.
fn adb_command(adb: &PathBuf) -> Command {
    #[allow(unused_mut)]
    let mut command = Command::new(adb);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

/// Runs adb and returns stdout, failing on a non-zero exit or after `timeout`.
fn run(adb: &PathBuf, args: &[&str], timeout: Duration) -> Result<String, String> {
    let mut child = adb_command(adb)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;

    let start = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status;
        }
        if start.elapsed() > timeout {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("adb {} timed out", args.join(" ")));
        }
        std::thread::sleep(Duration::from_millis(15));
    };

    let mut stdout = String::new();
    let mut stderr = String::new();
    if let Some(mut out) = child.stdout.take() { let _ = out.read_to_string(&mut stdout); }
    if let Some(mut err) = child.stderr.take() { let _ = err.read_to_string(&mut stderr); }

    if status.success() {
        Ok(stdout)
    } else {
        Err(if stderr.trim().is_empty() { stdout.trim().to_string() } else { stderr.trim().to_string() })
    }
}

/// `(serial, model)` of every device in the "device" state.
fn list_devices(adb: &PathBuf) -> Result<Vec<(String, String)>, String> {
    let out = run(adb, &["devices", "-l"], Duration::from_secs(5))?;
    Ok(out.lines().skip(1).filter_map(|line| {
        let parts: Vec<&str> = line.split_whitespace().collect();
        if parts.len() < 2 || parts[1] != "device" { return None; }
        let model = parts.iter().find_map(|p| p.strip_prefix("model:")).unwrap_or("?");
        Some((parts[0].to_string(), model.to_string()))
    }).collect())
}

fn find_adb() -> Option<PathBuf> {
    let exe = if cfg!(windows) { "adb.exe" } else { "adb" };
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from);

    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(adb) = std::env::var_os("ADB") { candidates.push(adb.into()); }
    for var in ["ANDROID_HOME", "ANDROID_SDK_ROOT"] {
        if let Some(root) = std::env::var_os(var) { candidates.push(PathBuf::from(root).join("platform-tools").join(exe)); }
    }
    if let Some(home) = &home {
        if cfg!(target_os = "macos") { candidates.push(home.join("Library/Android/sdk/platform-tools").join(exe)); }
        if cfg!(target_os = "linux") { candidates.push(home.join("Android/Sdk/platform-tools").join(exe)); }
    }
    if cfg!(windows) {
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            candidates.push(PathBuf::from(local).join("Android/Sdk/platform-tools").join(exe));
        }
    }
    if cfg!(target_os = "macos") {
        candidates.push("/opt/homebrew/bin/adb".into());
        candidates.push("/usr/local/bin/adb".into());
    }

    if let Some(found) = candidates.into_iter().find(|p| p.is_file()) {
        return Some(found);
    }

    // last resort: PATH (apps launched from Finder get a minimal PATH, hence the list above)
    std::env::var_os("PATH").and_then(|paths| {
        std::env::split_paths(&paths).map(|dir| dir.join(exe)).find(|p| p.is_file())
    })
}
