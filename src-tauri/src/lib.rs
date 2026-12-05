mod files;
mod gamepad;
mod robocol;
mod usb;

use tauri::webview::PageLoadEvent;
use tauri::{Manager, RunEvent};
use tauri_plugin_log::{Target, TargetKind};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_window_state::StateFlags;

/// Address of a Control Hub's Robot Controller on its own Wi-Fi network.
/// While the hub is attached over USB, traffic for this address goes through the USB tunnel.
pub const HUB_ADDRESS: &str = "192.168.43.1";

/// Robot Controller on an Android phone (Wi-Fi Direct group owner).
const PHONE_RC_ADDRESS: &str = "192.168.49.1";

/// Opens links that leave the app in the system browser. The hub's own web pages
/// (embedded Dashboard / Panels, over USB on 127.0.0.1 or over Wi-Fi) stay in the app.
fn external_navigation_plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::<R>::new("external-navigation")
        .on_navigation(|webview, url| {
            let internal_host = matches!(
                url.host_str(),
                Some("localhost" | "127.0.0.1" | "tauri.localhost" | "::1" | "[::1]")
            ) || url.host_str() == Some(HUB_ADDRESS)
                || url.host_str() == Some(PHONE_RC_ADDRESS);

            if url.scheme() == "tauri" || internal_host {
                return true;
            }

            if matches!(url.scheme(), "http" | "https" | "mailto" | "tel") {
                log::info!("opening external link in system browser: {}", url);
                let _ = webview.opener().open_url(url.as_str(), None::<&str>);
                return false;
            }

            true
        })
        .build()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(
            tauri_plugin_log::Builder::new()
                .targets([
                    Target::new(TargetKind::Stdout),
                    Target::new(TargetKind::LogDir { file_name: None }),
                    Target::new(TargetKind::Webview),
                ])
                .level(log::LevelFilter::Info)
                .build(),
        )
        .plugin(tauri_plugin_opener::init())
        .plugin(external_navigation_plugin())
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            // restore size/position, but leave showing the window to on_page_load
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::all() & !StateFlags::VISIBLE)
                .build(),
        )
        .setup(|app| {
            let handle = app.handle().clone();

            let usb = usb::UsbTransport::start(handle.clone());
            app.manage(robocol::Robocol::start(handle.clone(), usb.clone()));
            app.manage(usb);
            gamepad::start(handle);

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            robocol::send_packet,
            robocol::robocol_error,
            usb::usb_status,
            files::import_config,
            files::export_config,
        ])
        // the window starts hidden and appears once the UI has rendered (no white flash)
        .on_page_load(|webview, payload| {
            if webview.label() == "main" && matches!(payload.event(), PageLoadEvent::Finished) {
                let _ = webview.window().show();
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building the app");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            // stop the relay on the hub and drop our adb forwards
            handle.state::<std::sync::Arc<usb::UsbTransport>>().stop();
        }
    });
}
