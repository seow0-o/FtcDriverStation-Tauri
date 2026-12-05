//! Native gamepad input via gilrs, so controllers work regardless of the
//! webview's Gamepad API support or window focus.
//!
//! State is sent to the frontend in the W3C "standard gamepad" layout
//! (buttons[0..17], axes[0..4], Y axes positive = down), which is what the
//! Robocol gamepad mapping in the frontend expects.

use std::time::Duration;

use gilrs::{Axis, Button, Gilrs};
use serde::Serialize;
use tauri::{AppHandle, Emitter};

const STANDARD_BUTTONS: [Button; 17] = [
    Button::South,         // 0  A
    Button::East,          // 1  B
    Button::West,          // 2  X
    Button::North,         // 3  Y
    Button::LeftTrigger,   // 4  left bumper
    Button::RightTrigger,  // 5  right bumper
    Button::LeftTrigger2,  // 6  left trigger (analog)
    Button::RightTrigger2, // 7  right trigger (analog)
    Button::Select,        // 8  back
    Button::Start,         // 9  start
    Button::LeftThumb,     // 10 left stick button
    Button::RightThumb,    // 11 right stick button
    Button::DPadUp,        // 12
    Button::DPadDown,      // 13
    Button::DPadLeft,      // 14
    Button::DPadRight,     // 15
    Button::Mode,          // 16 guide
];

#[derive(Clone, Serialize, PartialEq)]
pub struct PadState {
    id: usize,
    name: String,
    buttons: Vec<f32>,
    axes: [f32; 4],
}

fn round(v: f32) -> f32 {
    (v * 1000.0).round() / 1000.0
}

pub fn start(app: AppHandle) {
    std::thread::Builder::new()
        .name("gamepads".into())
        .spawn(move || {
            let mut gilrs = match Gilrs::new() {
                Ok(g) => g,
                Err(e) => {
                    eprintln!("[gamepad] gilrs unavailable: {e}");
                    let _ = app.emit("gamepad-error", e.to_string());
                    return;
                }
            };

            let mut last: Vec<PadState> = Vec::new();
            loop {
                while gilrs.next_event().is_some() {}

                let pads: Vec<PadState> = gilrs.gamepads()
                    .filter(|(_, pad)| pad.is_connected())
                    .map(|(id, pad)| PadState {
                        id: usize::from(id),
                        name: pad.name().to_string(),
                        buttons: STANDARD_BUTTONS.iter()
                            .map(|&b| round(pad.button_data(b).map(|d| d.value()).unwrap_or(0.0)))
                            .collect(),
                        axes: [
                            round(pad.value(Axis::LeftStickX)),
                            round(-pad.value(Axis::LeftStickY)),
                            round(pad.value(Axis::RightStickX)),
                            round(-pad.value(Axis::RightStickY)),
                        ],
                    })
                    .collect();

                if pads != last {
                    let _ = app.emit("gamepads", &pads);
                    last = pads;
                }

                std::thread::sleep(Duration::from_millis(8));
            }
        })
        .expect("spawn gamepad thread");
}
