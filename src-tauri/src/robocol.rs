//! Robocol transport: the UDP socket the Driver Station protocol runs on.
//! Packets are encoded/decoded in the frontend; this module only moves bytes.

use std::net::UdpSocket;
use std::sync::Arc;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use crate::usb::UsbTransport;
use crate::HUB_ADDRESS;

const ROBOCOL_PORT: u16 = 20884;

#[derive(Clone, Serialize)]
pub struct PacketEvent {
    pub data: Vec<u8>,
    pub from: String,
}

pub struct Robocol {
    socket: Option<UdpSocket>,
    error: Option<String>,
    usb: Arc<UsbTransport>,
}

impl Robocol {
    pub fn start(app: AppHandle, usb: Arc<UsbTransport>) -> Self {
        // The RC answers on port 20884, so the Wi-Fi path needs exactly that port.
        // If something else holds it (e.g. another Driver Station), USB still works.
        let socket = match UdpSocket::bind(("0.0.0.0", ROBOCOL_PORT)) {
            Ok(socket) => socket,
            Err(e) => {
                eprintln!("[robocol] cannot bind UDP {ROBOCOL_PORT}: {e}");
                return Self {
                    socket: UdpSocket::bind(("0.0.0.0", 0)).ok(),
                    error: Some(format!("UDP port {ROBOCOL_PORT} is in use ({e}). Wi-Fi connection unavailable; USB still works.")),
                    usb,
                };
            }
        };

        let rx = socket.try_clone().expect("clone UDP socket");
        let usb_rx = usb.clone();

        std::thread::Builder::new()
            .name("robocol-udp".into())
            .spawn(move || {
                let mut buf = vec![0u8; 65535];
                loop {
                    match rx.recv_from(&mut buf) {
                        Ok((n, from)) => {
                            let from = from.ip().to_string();
                            // the hub is already reachable over USB; ignore its Wi-Fi copy
                            if usb_rx.is_connected() && from == HUB_ADDRESS {
                                continue;
                            }
                            let _ = app.emit("robocol-packet", PacketEvent { data: buf[..n].to_vec(), from });
                        }
                        Err(_) => std::thread::sleep(Duration::from_millis(20)),
                    }
                }
            })
            .expect("spawn UDP thread");

        Self { socket: Some(socket), error: None, usb }
    }
}

#[tauri::command]
pub fn send_packet(state: State<'_, Robocol>, data: Vec<u8>, to: String) -> Result<(), String> {
    if to == HUB_ADDRESS && state.usb.is_connected() {
        state.usb.send(&data);
        return Ok(());
    }

    let Some(socket) = &state.socket else { return Ok(()) };
    // unreachable networks are normal while searching for a robot; don't spam errors
    let _ = socket.send_to(&data, (to.as_str(), ROBOCOL_PORT));
    Ok(())
}

#[tauri::command]
pub fn robocol_error(state: State<'_, Robocol>) -> Option<String> {
    state.error.clone()
}
