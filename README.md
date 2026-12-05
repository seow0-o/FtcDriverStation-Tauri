# FTC DS — Tauri

A rebuild of [Epiteugma/FtcDriverStation](https://github.com/Epiteugma/FtcDriverStation), the Electron desktop
FTC Driver Station, on [Tauri 2](https://v2.tauri.app): a Rust backend with a React frontend built from the
[tauri-ui](https://github.com/agmmnn/tauri-ui) template (shadcn/ui, Tailwind 4), themed strictly black and white.
It speaks the same Robocol protocol as the phone Driver Station, so nothing needs to be installed on the robot.

## Features

- **Control**: OpMode picker, Init / Start / Stop, Auto → TeleOp queueing, match timer, telemetry
- **Graph**: live plot of numeric telemetry (series told apart by line style)
- **Field**: robot pose on a 12 ft field from telemetry keys, with path trail
- **Configuration**: create, edit, scan, activate, import/export and delete robot configurations
- **Dashboard / Panels**: the hub's RC console + FTC Dashboard (8080) and Panels (8001), embedded or in their own window
- **USB connection**: plug a Control Hub in over USB and it connects without Wi-Fi, just like REV Hardware Client
- **Gamepads**: native controller input (gilrs); bind with Start + A / Start + B, or use the keyboard

## Layout

```
src/                     React frontend
  components/ui/         shadcn/ui components
  components/            sidebar, status header, hardware editor
  lib/store.ts           tiny global store (plain objects + useSyncExternalStore)
  lib/robocol/           Robocol packet encoding (shared with the Electron app)
  lib/robocol.ts         protocol state machine
  lib/configuration.ts   robot configuration XML <-> JSON
  lib/gamepads.ts        gamepad slots, binding, keyboard controller
  views/                 Control, Graph, Field, Configuration, HubPage
src-tauri/src/
  robocol.rs             UDP socket (port 20884)
  usb.rs                 USB tunnel: adb + relay on the hub, web port forwards
  gamepad.rs             gilrs -> standard gamepad layout
  files.rs               config import/export dialogs
relay/                   hub-side relay (Java -> dex), embedded as src-tauri/resources/usb-relay.dex
```

## How USB works

Robocol is UDP, and `adb forward` only carries TCP. When a Control Hub shows up in `adb devices`,
the app pushes a small relay to `/data/local/tmp`, runs it with `app_process`, and tunnels each datagram through
`adb forward` as a length-prefixed frame. The relay binds `127.0.0.1:20884` on the hub (the Robot Controller only
binds its Wi-Fi address), so the RC sees an ordinary Driver Station. Ports 8080/8000/8001/8002 are forwarded
for the web pages.

`adb` is looked up via `$ADB`, `$ANDROID_HOME`, `$ANDROID_SDK_ROOT`, the default Android Studio SDK location,
Homebrew, then `PATH`.

## Develop

Requirements: [Bun](https://bun.sh), Rust (`rustup`), and on macOS the Xcode command line tools.

```sh
bun install
bun run tauri dev      # run with hot reload (Cmd+D opens the debug panel)
bun run app            # release build -> src-tauri/target/release/bundle/
bun run build:relay    # rebuild the hub relay after editing relay/ (needs a JDK + Android build-tools)
```

Shortcuts: Cmd+B toggles the sidebar, Cmd+Shift+L switches light/dark.

## Credits

- **[Epiteugma/FtcDriverStation](https://github.com/Epiteugma/FtcDriverStation)**: the original Electron desktop Driver Station.
  This project is based on it: the Robocol packet code (`src/lib/robocol/`), the protocol state machine and the robot
  configuration handling are ported from it. The USB connection, the Rust backend and the new UI were added here.
- **[agmmnn/tauri-ui](https://github.com/agmmnn/tauri-ui)** (MIT): the React + shadcn/ui + Tauri template the frontend
  started from.
- **[shadcn/ui](https://ui.shadcn.com)** (MIT): UI components in `src/components/ui/`.
