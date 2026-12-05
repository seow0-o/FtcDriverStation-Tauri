// USB link state from the backend (see src-tauri/src/usb.rs).
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { HUB_ADDRESS } from './transport';
import { notify } from './store';

export interface UsbStatus {
    state: 'no-adb' | 'searching' | 'connecting' | 'connected';
    serial?: string | null;
    model?: string | null;
    error?: string | null;
    /** hub port -> local port (JSON object keys are strings) */
    webPorts?: Record<string, number>;
}

export const usb: { status: UsbStatus } = { status: { state: 'searching' } };

invoke<UsbStatus>('usb_status').then(status => { usb.status = status; notify(); }).catch(() => {});
listen<UsbStatus>('usb-status', event => { usb.status = event.payload; notify(); });

/** Base URL of a web server on the hub: via the USB forward when attached, else over Wi-Fi. */
export function hubUrl(port: number) {
    const local = usb.status.state === 'connected' ? usb.status.webPorts?.[port] : undefined;
    return local ? `http://127.0.0.1:${local}` : `http://${HUB_ADDRESS}:${port}`;
}

export function hubVia(port: number): 'USB' | 'Wi-Fi' {
    return usb.status.state === 'connected' && usb.status.webPorts?.[port] ? 'USB' : 'Wi-Fi';
}
