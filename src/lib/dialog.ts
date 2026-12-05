// Native macOS/Windows dialogs (window.confirm/alert are not available in the Tauri webview).
import { ask, message } from '@tauri-apps/plugin-dialog';
import { invoke } from '@tauri-apps/api/core';

export function confirmAction(text: string, okLabel = 'OK', destructive = false) {
    return ask(text, { title: 'FTC DS', kind: destructive ? 'warning' : 'info', okLabel, cancelLabel: 'Cancel' });
}

export function showMessage(text: string) {
    return message(text, { title: 'FTC DS', kind: 'info' });
}

export function importConfigFile() {
    return invoke<{ name: string; contents: string } | null>('import_config');
}

export function exportConfigFile(name: string, contents: string) {
    return invoke<boolean>('export_config', { name, contents });
}
