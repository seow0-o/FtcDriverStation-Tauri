// Gamepad slots 1 and 2. Physical controllers come from the Rust backend (gilrs) in the
// standard layout; the keyboard can stand in as a synthetic controller.
// Binding works like the phone DS: hold Start + A for gamepad 1, Start + B for gamepad 2.
import { listen } from '@tauri-apps/api/event';
import GamepadPacket, { GamepadID } from './robocol/packets/gamepad';
import { notify } from './store';

const DEADZONE = 0.1;

interface PadState {
    id: number;
    name: string;
    buttons: number[]; // 17, standard mapping
    axes: number[];    // 4, Y positive = down
}

export interface Slot {
    index: number;           // backend pad id, -1 = none
    name: string;
    latestData: GamepadPacket | null;
    needsUpdate: boolean;
    bindLock: boolean;
    keyboard: boolean;
}

function emptySlot(): Slot {
    return { index: -1, name: '', latestData: null, needsUpdate: false, bindLock: false, keyboard: false };
}

export const slots = ({ gamepad1: emptySlot(), gamepad2: emptySlot() });
export const pads: { list: PadState[]; error: string | null } = { list: [], error: null };

listen<PadState[]>('gamepads', event => {
    const before = pads.list.map(p => p.id + p.name).join();
    pads.list = event.payload;
    if (pads.list.map(p => p.id + p.name).join() !== before) notify();
});
listen<string>('gamepad-error', event => { pads.error = event.payload; notify(); });

const pressedKeys = new Set<string>();

function isTyping(event: KeyboardEvent) {
    const el = event.target as HTMLElement | null;
    return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
}

window.addEventListener('keydown', event => {
    if (!slots.gamepad1.keyboard && !slots.gamepad2.keyboard) return;
    if (isTyping(event)) return;
    pressedKeys.add(event.code);
    if (event.code === 'Space' || event.code.startsWith('Arrow') || event.code === 'Backspace') event.preventDefault();
});
window.addEventListener('keyup', event => pressedKeys.delete(event.code));
window.addEventListener('blur', () => pressedKeys.clear());

export function toggleKeyboard(user: 1 | 2) {
    queueMicrotask(notify);
    const slot = user === 1 ? slots.gamepad1 : slots.gamepad2;
    const other = user === 1 ? slots.gamepad2 : slots.gamepad1;

    slot.keyboard = !slot.keyboard;
    slot.index = -1;
    slot.name = slot.keyboard ? 'Keyboard' : '';
    slot.latestData = new GamepadPacket();
    slot.needsUpdate = true;

    if (slot.keyboard && other.keyboard) {
        other.keyboard = false;
        other.name = '';
        other.latestData = new GamepadPacket();
        other.needsUpdate = true;
    }
}

export function unbind(user: 1 | 2) {
    queueMicrotask(notify);
    const slot = user === 1 ? slots.gamepad1 : slots.gamepad2;
    Object.assign(slot, emptySlot(), { latestData: new GamepadPacket(), needsUpdate: true });
}

function clean(v: number) {
    if (Math.abs(v) < DEADZONE) return 0;
    return Math.max(-1, Math.min(1, v));
}

function changed(a: GamepadPacket, b: Record<string, any>) {
    for (const key in a) if ((a as any)[key] !== b[key]) return true;
    return false;
}

function update(pad: PadState, slot: Slot, user: 1 | 2) {
    const packet = slot.latestData ?? new GamepadPacket();
    const old = { ...packet };
    const pressed = (i: number) => (pad.buttons[i] ?? 0) > 0.5;

    packet.user = user;
    packet.id = pad.id;
    packet.a = pressed(0);
    packet.b = pressed(1);
    packet.x = pressed(2);
    packet.y = pressed(3);
    packet.leftBumper = pressed(4);
    packet.rightBumper = pressed(5);
    packet.leftTrigger = pad.buttons[6] ?? 0;
    packet.rightTrigger = pad.buttons[7] ?? 0;
    packet.back = pressed(8);
    packet.start = pressed(9);
    packet.leftStickButton = pressed(10);
    packet.rightStickButton = pressed(11);
    packet.dpadUp = pressed(12);
    packet.dpadDown = pressed(13);
    packet.dpadLeft = pressed(14);
    packet.dpadRight = pressed(15);
    packet.guide = pressed(16);
    packet.leftStickX = clean(pad.axes[0]);
    packet.leftStickY = clean(pad.axes[1]);
    packet.rightStickX = clean(pad.axes[2]);
    packet.rightStickY = clean(pad.axes[3]);

    // don't leak the bind chord (Start + A/B) to the robot until it is released
    if (!packet.start && (user === 1 ? !packet.a : !packet.b)) slot.bindLock = false;
    if (slot.bindLock) {
        packet.start = false;
        if (user === 1) packet.a = false;
        else packet.b = false;
    }

    slot.needsUpdate ||= changed(packet, old);
    slot.latestData = packet;
}

function axis(negativeKey: string, positiveKey: string) {
    return (pressedKeys.has(positiveKey) ? 1 : 0) - (pressedKeys.has(negativeKey) ? 1 : 0);
}

function updateKeyboard(slot: Slot, user: 1 | 2) {
    const packet = slot.latestData ?? new GamepadPacket();
    const old = { ...packet };
    const k = (code: string) => pressedKeys.has(code);

    packet.user = user;
    packet.id = GamepadID.Synthetic;
    packet.leftStickX = axis('KeyA', 'KeyD');
    packet.leftStickY = axis('KeyW', 'KeyS');
    packet.rightStickX = axis('ArrowLeft', 'ArrowRight');
    packet.rightStickY = axis('ArrowUp', 'ArrowDown');
    packet.a = k('Space');
    packet.b = k('KeyB');
    packet.x = k('KeyX');
    packet.y = k('KeyY');
    packet.leftBumper = k('KeyQ');
    packet.rightBumper = k('KeyE');
    packet.leftTrigger = k('KeyZ') ? 1 : 0;
    packet.rightTrigger = k('KeyC') ? 1 : 0;
    packet.back = k('Backspace');
    packet.start = k('Enter');
    packet.leftStickButton = k('ShiftLeft') || k('ShiftRight');
    packet.rightStickButton = k('ControlLeft') || k('ControlRight');
    packet.dpadUp = k('KeyI');
    packet.dpadDown = k('KeyK');
    packet.dpadLeft = k('KeyJ');
    packet.dpadRight = k('KeyL');

    slot.needsUpdate ||= changed(packet, old);
    slot.latestData = packet;
}

function bind() {
    for (const pad of pads.list) {
        if ((pad.buttons[9] ?? 0) < 0.5) continue; // Start held?

        const a = (pad.buttons[0] ?? 0) > 0.5;
        const b = (pad.buttons[1] ?? 0) > 0.5;
        if (!a && !b) continue;

        const [slot, other] = a ? [slots.gamepad1, slots.gamepad2] : [slots.gamepad2, slots.gamepad1];
        if (slot.index === pad.id && !slot.keyboard) continue;

        slot.keyboard = false;
        slot.index = pad.id;
        slot.name = pad.name;
        slot.bindLock = true;

        if (other.index === pad.id) {
            Object.assign(other, emptySlot(), { latestData: new GamepadPacket(), needsUpdate: true });
        }
    }
}

/** Called from the protocol loop at 60 Hz. */
let slotSignature = '';

export function pollGamepads() {
    pollInner();
    const sig = [slots.gamepad1, slots.gamepad2].map(s => `${s.index}:${s.keyboard}:${s.name}`).join('|');
    if (sig !== slotSignature) {
        slotSignature = sig;
        notify();
    }
}

function pollInner() {
    bind();

    for (const [slot, user] of [[slots.gamepad1, 1], [slots.gamepad2, 2]] as [Slot, 1 | 2][]) {
        if (slot.keyboard) {
            updateKeyboard(slot, user);
        } else if (slot.index >= 0) {
            const pad = pads.list.find(p => p.id === slot.index);
            if (pad) update(pad, slot, user);
            else {
                // controller unplugged
                slot.index = -1;
                slot.name = '';
                slot.needsUpdate = true;
            }
        }
    }
}
