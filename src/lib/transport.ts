// Bridge to the Rust backend, which owns the UDP socket and the USB tunnel.
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

export const HUB_ADDRESS = '192.168.43.1';
/** Robot Controller running on an Android phone in Wi-Fi Direct group-owner mode. */
export const PHONE_RC_ADDRESS = '192.168.49.1';

export function sendPacket(data: Uint8Array, to: string) {
    invoke('send_packet', { data: Array.from(data), to }).catch(() => {});
}

export function onPacket(listener: (data: Uint8Array, from: string) => void) {
    return listen<{ data: number[]; from: string }>('robocol-packet', event => {
        listener(new Uint8Array(event.payload.data), event.payload.from);
    });
}

export function robocolError(): Promise<string | null> {
    return invoke<string | null>('robocol_error').catch(() => null);
}
