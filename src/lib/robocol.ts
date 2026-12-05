// Driver Station protocol state machine (ported from the Electron app's util/robocol.svelte.ts).
import { deserialize, type DeserializeResult } from './robocol/serialization';
import PeerDiscovery, { PeerType } from './robocol/packets/peerDiscovery';
import Heartbeat from './robocol/packets/heartbeat';
import Telemetry from './robocol/packets/telemetry';
import { RobotState } from './robocol/types';
import Command from './robocol/packets/command';
import Gamepad from './robocol/packets/gamepad';
import { sendPacket, onPacket, HUB_ADDRESS, PHONE_RC_ADDRESS } from './transport';
import { pollGamepads, slots } from './gamepads';
import { notify } from './store';

export interface OpMode {
    name: string;
    group: string;
    flavor: 'AUTONOMOUS' | 'TELEOP' | 'SYSTEM';
    source?: string;
}

export const connection = ({
    remote: null as string | null,
    overridden: false,
    active: true,

    commandQueue: new Map<Command, number[]>(),

    seqNum: 0,
    lastPing: 0,
    lastHeartbeat: 0,
});

export const DEFAULT_OP_MODE_NAME = '$Stop$Robot$';

export enum OpModeState {
    Init, Looping
}

export const robot = ({
    batteryLevel: 0,
    state: RobotState.Unknown,

    opModes: [] as OpMode[],
    opModeState: OpModeState.Looping,
    activeOpMode: DEFAULT_OP_MODE_NAME,

    configurations: [] as any[],
    deviceList: {} as Record<string, any>,
    activeConfiguration: null as any,
    onConfigurationResponse: null as ((xml: string) => void) | null,
    onScanResponse: null as ((resp: any) => void) | null,
    onModuleDiscoveryResponse: null as ((resp: any) => void) | null,

    systemTelemetry: null as Telemetry | null,
    telemetry: null as Telemetry | null,
    stackTrace: null as string | null,
});

const SETTINGS_KEY = 'robotControl.timer';
const savedTimer = (() => {
    try { return JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'); } catch { return {}; }
})();

export const robotControl = ({
    selectedOpMode: '',
    queuedOpMode: '',

    timer: {
        useAuto: !!savedTimer.useAuto,
        useTeleOp: !!savedTimer.useTeleOp,
        initTeleOp: !!savedTimer.initTeleOp,

        start: null as number | null,
        time: 0,
        formatted: '0:00',
    },
});

export function saveTimerSettings() {
    notify();
    const { useAuto, useTeleOp, initTeleOp } = robotControl.timer;
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ useAuto, useTeleOp, initTeleOp }));
}

/** Graph / field views subscribe here instead of the old pop-out windows' postMessage. */
export const telemetryListeners = new Set<(packet: Telemetry) => void>();

export const TELEMETRY_SYSTEM_NONE_KEY = '$System$None$';
export const TELEMETRY_SYSTEM_ERROR_KEY = '$System$Error$';
export const TELEMETRY_SYSTEM_WARNING_KEY = '$System$Warning$';
export const TELEMETRY_NUMBER_LINE_REGEX = /^(.*) : 0*(-?[0-9]+(?:\.[0-9]+)?)$/g;

const BATTERY_LEVEL_KEY = '$Robot$Battery$Level$';
const NO_VOLTAGE_SENSOR_KEY = '$no$voltage$sensor$';
const ASSUME_DISCONNECT_TIMER = 2000;
const LOOP_INTERVAL = 1000 / 60;

const discovery = new PeerDiscovery().serialize();

export enum Commands {
    InitOpMode = 'CMD_INIT_OP_MODE',
    RunOpMode = 'CMD_RUN_OP_MODE',

    RequestActiveConfig = 'CMD_REQUEST_ACTIVE_CONFIG',
    RequestConfigurations = 'CMD_REQUEST_CONFIGURATIONS',
    RequestConfigurationsResp = 'CMD_REQUEST_CONFIGURATIONS_RESP',
    RequestParticularConfiguration = 'CMD_REQUEST_PARTICULAR_CONFIGURATION',
    RequestParticularConfigurationResp = 'CMD_REQUEST_PARTICULAR_CONFIGURATION_RESP',
    RequestUserDeviceTypes = 'CMD_REQUEST_USER_DEVICE_TYPES',
    RequestOpModeList = 'CMD_REQUEST_OP_MODE_LIST',
    SaveConfiguration = 'CMD_SAVE_CONFIGURATION',
    RestartRobot = 'CMD_RESTART_ROBOT',

    Scan = 'CMD_SCAN',
    ScanResp = 'CMD_SCAN_RESP',
    DiscoverLynxModules = 'CMD_DISCOVER_LYNX_MODULES',
    DiscoverLynxModulesResp = 'CMD_DISCOVER_LYNX_MODULES_RESP',

    ActivateConfig = 'CMD_ACTIVATE_CONFIGURATION',
    DeleteConfig = 'CMD_DELETE_CONFIGURATION',

    NotifyActiveConfiguration = 'CMD_NOTIFY_ACTIVE_CONFIGURATION',
    NotifyUserDeviceList = 'CMD_NOTIFY_USER_DEVICE_LIST',
    NotifyOpModeList = 'CMD_NOTIFY_OP_MODE_LIST',
    NotifyInitOpMode = 'CMD_NOTIFY_INIT_OP_MODE',
    NotifyRunOpMode = 'CMD_NOTIFY_RUN_OP_MODE',
    ShowStacktrace = 'CMD_SHOW_STACKTRACE',
}

function onTimerEnd() {
    let runningOpMode = robot.opModes.find(o => o.name === robot.activeOpMode);
    if (!runningOpMode || runningOpMode.flavor === 'SYSTEM') return;

    robotControl.timer.start = null;

    switch (runningOpMode.flavor) {
        case 'TELEOP':
            if (robotControl.timer.time === 120 && robot.opModeState === OpModeState.Looping) {
                sendCommand(Commands.InitOpMode, DEFAULT_OP_MODE_NAME);
            } else if (robotControl.timer.time === 8 && robot.opModeState === OpModeState.Init) {
                sendCommand(Commands.RunOpMode, robot.activeOpMode);
            }
            break;
        case 'AUTONOMOUS':
            if (robot.opModeState !== OpModeState.Looping) return;

            if (robotControl.timer.initTeleOp && robotControl.queuedOpMode) {
                robotControl.timer.time = 8;
                robotControl.timer.start = Date.now();

                robotControl.selectedOpMode = robotControl.queuedOpMode;
                sendCommand(Commands.InitOpMode, robotControl.selectedOpMode);
            } else {
                sendCommand(Commands.InitOpMode, DEFAULT_OP_MODE_NAME);
            }
            break;
    }
}

function tickTimer() {
    let selectedOpMode = robot.opModes.find(o => o.name === robotControl.selectedOpMode);
    let queuedOpMode = robot.opModes.find(o => o.name === robotControl.queuedOpMode);

    let time: number;

    if (!robotControl.timer.start) {
        robotControl.timer.time = time =
            robotControl.timer.useAuto && selectedOpMode?.flavor === 'AUTONOMOUS' ? 30 :
            robotControl.timer.useTeleOp && selectedOpMode?.flavor === 'TELEOP' ? 120 : 0;
    } else {
        let elapsed = (Date.now() - robotControl.timer.start) / 1e3;
        time = robotControl.timer.time - elapsed;

        if (time <= 0) {
            time = 0;
            onTimerEnd();
        }

        time++;
    }

    time += robotControl.timer.useTeleOp && queuedOpMode ? 120 : 0;
    const formatted = ~~(time / 60) + ':' + (~~(time % 60) + '').padStart(2, '0');
    if (formatted !== robotControl.timer.formatted) robotControl.timer.formatted = formatted;
}

function send(packet: Uint8Array, to = connection.remote) {
    if (to) sendPacket(packet, to);
}

let lastSignature = '';

function loop() {
    loopInner();
    const signature = `${robotControl.timer.formatted}|${connection.remote}|${connection.active}|${robot.state}`;
    if (signature !== lastSignature) {
        lastSignature = signature;
        notify();
    }
}

function loopInner() {
    tickTimer();
    pollGamepads();

    if (!connection.active || Date.now() - connection.lastHeartbeat > ASSUME_DISCONNECT_TIMER && !!connection.remote) {
        if (connection.remote) {
            connection.remote = null;
            connection.seqNum = 0;

            robot.state = RobotState.Unknown;
            robot.batteryLevel = 0;

            robotControl.timer.start = null;
        }
        return;
    }

    if (Date.now() - connection.lastPing > 200) {
        connection.lastPing = Date.now();

        if (connection.remote) {
            const heartbeat = new Heartbeat();
            heartbeat.seqNum = ++connection.seqNum;
            heartbeat.timestamp = BigInt(Date.now()) * 1000000n;
            heartbeat.t0 = BigInt(Date.now());
            heartbeat.timezoneId = 'GMT';

            send(heartbeat.serialize());
        } else {
            send(discovery, HUB_ADDRESS);
            send(discovery, PHONE_RC_ADDRESS);
        }
    }

    processQueuedCommands();

    for (const slot of [slots.gamepad1, slots.gamepad2]) {
        if (!slot.latestData || !slot.needsUpdate || !connection.remote) continue;

        if (slot.index === -1 && !slot.keyboard) {
            // unbound: tell the RC the gamepad is gone (synthetic, all neutral)
            slot.latestData = new Gamepad();
            slot.latestData.user = slot === slots.gamepad1 ? 1 : 2;
            slot.latestData.id = -2;
        }

        slot.latestData.seqNum = ++connection.seqNum;
        slot.latestData.timestamp = BigInt(Date.now());

        send(slot.latestData.serialize());
        slot.needsUpdate = false;
    }
}

export function sendCommand(name: string, extra?: any) {
    if (!connection.remote) return;

    let command = new Command();

    command.timestamp = BigInt(Date.now());
    command.seqNum = ++connection.seqNum;
    command.name = name;
    command.extra = extra || '';

    send(command.serialize());
    connection.commandQueue.set(command, [1, Date.now()]);
}

function processQueuedCommands() {
    for (let [command, [attempts, lastSent]] of connection.commandQueue.entries()) {
        if (Date.now() - lastSent < 100) continue;

        send(command.serialize());
        connection.commandQueue.set(command, [++attempts, Date.now()]);

        if (attempts > 10) connection.commandQueue.delete(command);
    }
}

function handle(packet: DeserializeResult, from: string) {
    if (packet instanceof PeerDiscovery && !connection.remote) {
        connection.overridden = packet.peerType === PeerType.NotConnectedDueToPreexistingConnection;
        if (packet.peerType !== PeerType.Peer) return;

        connection.remote = from;
        connection.seqNum = 0;
        connection.lastPing = 0;
        connection.lastHeartbeat = Date.now();

        sendCommand(Commands.RequestActiveConfig);
        sendCommand(Commands.RequestConfigurations);
        sendCommand(Commands.RequestUserDeviceTypes);
        sendCommand(Commands.RequestOpModeList);
    }

    if (connection.remote !== from) return;

    if (packet instanceof Telemetry) handleTelemetry(packet);
    else if (packet instanceof Command) handleCommand(packet);
    else if (packet instanceof Heartbeat) {
        connection.lastHeartbeat = Date.now();
        robot.state = packet.robotState;
    }
}

function handleTelemetry(packet: Telemetry) {
    robot.state = packet.robotState;

    if (packet.tag === TELEMETRY_SYSTEM_ERROR_KEY || packet.tag === TELEMETRY_SYSTEM_WARNING_KEY || packet.tag === TELEMETRY_SYSTEM_NONE_KEY) {
        robot.systemTelemetry = packet;
        return;
    }

    if (packet.dataStrings.has(BATTERY_LEVEL_KEY)) {
        let batteryLevel = packet.dataStrings.get(BATTERY_LEVEL_KEY);
        robot.batteryLevel = batteryLevel === NO_VOLTAGE_SENSOR_KEY ? 0 : (parseFloat(batteryLevel ?? '') || 0);
    }

    robot.telemetry = packet;
    for (const listener of telemetryListeners) listener(packet);
}

function handleCommand(packet: Command) {
    if (packet.acknowledged) { // incoming ACK
        for (let [command] of connection.commandQueue) {
            if (command.name !== packet.name || command.timestamp !== packet.timestamp) continue;

            connection.commandQueue.delete(command);
            break;
        }

        // configuration change ACK
        if (packet.name === Commands.SaveConfiguration || packet.name === Commands.ActivateConfig) {
            sendCommand(Commands.RestartRobot);
        }

        return;
    }

    let ack = new Command(); // outgoing ACK

    ack.timestamp = packet.timestamp;
    ack.seqNum = packet.seqNum;
    ack.name = packet.name;
    ack.acknowledged = true;

    send(ack.serialize());

    switch (packet.name) {
        case Commands.NotifyOpModeList:
            robot.opModes = packet.extra;
            break;
        case Commands.NotifyInitOpMode:
            robot.activeOpMode = packet.extra;
            robot.opModeState = OpModeState.Init;

            if (robot.activeOpMode === DEFAULT_OP_MODE_NAME) {
                robotControl.timer.start = null;
            }
            break;
        case Commands.NotifyRunOpMode: {
            robot.activeOpMode = packet.extra;
            robot.opModeState = OpModeState.Looping;

            let opMode = robot.opModes.find(o => o.name === robot.activeOpMode);

            if (
                opMode?.flavor === 'AUTONOMOUS' && robotControl.timer.useAuto ||
                opMode?.flavor === 'TELEOP' && robotControl.timer.useTeleOp
            ) {
                robotControl.timer.start = Date.now();
                robotControl.timer.time = opMode.flavor === 'AUTONOMOUS' ? 30 : 120;
            }
            break;
        }
        case Commands.ShowStacktrace:
            robot.stackTrace = packet.extra;
            break;
        case Commands.RequestConfigurationsResp:
            robot.configurations = packet.extra;
            break;
        case Commands.NotifyActiveConfiguration:
            robot.activeConfiguration = packet.extra;

            if (!robot.configurations.find(cfg => cfg.name === packet.extra.name)) {
                robot.configurations.push(packet.extra);
            }
            break;
        case Commands.NotifyUserDeviceList: {
            let deviceList: Record<string, any> = {};

            for (let i = 0; i < packet.extra?.length; i++) {
                let device = packet.extra[i];
                deviceList[device.xmlTag] = device;
            }

            robot.deviceList = deviceList;
            break;
        }
        case Commands.RequestParticularConfigurationResp:
            robot.onConfigurationResponse?.(packet.extra);
            break;
        case Commands.ScanResp:
            robot.onScanResponse?.(packet.extra);
            break;
        case Commands.DiscoverLynxModulesResp:
            robot.onModuleDiscoveryResponse?.(packet.extra);
            break;
    }
}

let started = false;

export function start() {
    if (started) return;
    started = true;

    onPacket((data, from) => {
        let packet = deserialize(data);
        if (packet) {
            handle(packet, from);
            notify();
        }
    });

    // setInterval (not requestAnimationFrame) so heartbeats keep flowing while the window is hidden
    setInterval(loop, LOOP_INTERVAL);
}

/** Pulls numeric values out of telemetry, both `addData` numbers and "key : 1.23" lines. */
export function numericTelemetry(telemetry: Telemetry) {
    let data: Record<string, number> = {};

    for (let [key, value] of telemetry.dataStrings) {
        if (key.startsWith('$') && key.endsWith('$')) continue;
        let match = Array.from(value.matchAll(TELEMETRY_NUMBER_LINE_REGEX))?.[0];
        if (match) data[match[1]] = parseFloat(match[2]);
    }

    for (let [key, value] of telemetry.dataNumbers) data[key] = value;

    return data;
}
