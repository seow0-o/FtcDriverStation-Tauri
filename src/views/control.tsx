import { PlayIcon, SquareIcon, ZapIcon } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle, CardAction } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Switch } from "@/components/ui/switch"
import { OptionSelect, type Option } from "@/components/option-select"
import { cn } from "@/lib/utils"
import {
  robot,
  robotControl,
  connection,
  sendCommand,
  saveTimerSettings,
  Commands,
  OpModeState,
  DEFAULT_OP_MODE_NAME,
  TELEMETRY_SYSTEM_NONE_KEY,
  TELEMETRY_SYSTEM_WARNING_KEY,
  type OpMode,
} from "@/lib/robocol"
import { RobotState } from "@/lib/robocol/types"
import { update, useStore } from "@/lib/store"

const byGroup = (a: OpMode, b: OpMode) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name)
const label = (o: OpMode) => (o.group && o.group !== "$$$$$$$" ? `${o.name}  ·  ${o.group}` : o.name)

function telemetryLines() {
  const t = robot.telemetry
  if (!t) return []
  const out: string[] = []
  for (const [key, value] of t.dataStrings) {
    if (key.startsWith("$") && key.endsWith("$")) continue
    out.push(value)
  }
  for (const [key, value] of t.dataNumbers) out.push(`${key} : ${value.toFixed(4)}`)
  return out
}

export function ControlView() {
  useStore()

  const autoModes = robot.opModes.filter((o) => o.flavor === "AUTONOMOUS").sort(byGroup)
  const teleModes = robot.opModes.filter((o) => o.flavor === "TELEOP").sort(byGroup)
  const selected = robot.opModes.find((o) => o.name === robotControl.selectedOpMode)

  const active = robot.activeOpMode !== DEFAULT_OP_MODE_NAME
  const initialized = robot.opModeState === OpModeState.Init && active
  const running = robot.opModeState === OpModeState.Looping && active
  const robotReady = !!connection.remote && robot.state === RobotState.Running

  const canInitOrStart = robotReady && !!selected && (initialized || (robot.opModeState === OpModeState.Looping && !active))
  const canStop =
    robotReady && active && (robot.opModeState === OpModeState.Init || robot.opModeState === OpModeState.Looping)

  const options: Option[] = [
    ...autoModes.map((o) => ({ value: o.name, label: label(o), group: "Autonomous" })),
    ...teleModes.map((o) => ({ value: o.name, label: label(o), group: "TeleOp" })),
  ]

  function select(name: string) {
    update(() => {
      robotControl.selectedOpMode = name
      // only an autonomous OpMode can queue a TeleOp to follow it
      if (robot.opModes.find((o) => o.name === name)?.flavor !== "AUTONOMOUS") robotControl.queuedOpMode = ""
    })
  }

  const t = robot.systemTelemetry
  const system =
    t && t.tag !== TELEMETRY_SYSTEM_NONE_KEY
      ? { warning: t.tag === TELEMETRY_SYSTEM_WARNING_KEY, text: t.dataStrings.get(t.tag) ?? "" }
      : null
  const lines = telemetryLines()
  const timer = robotControl.timer
  const isAuto = selected?.flavor === "AUTONOMOUS"

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 px-6 pt-1 pb-6">
      <div className="flex gap-4">
        <Card className="min-w-0 flex-1">
          <CardHeader>
            <CardTitle className="text-xs font-medium tracking-wide text-muted-foreground uppercase">OpMode</CardTitle>
            {selected && (
              <CardAction>
                <Badge variant="outline" className="font-semibold tracking-wider">
                  {isAuto ? "AUTO" : "TELEOP"}
                </Badge>
              </CardAction>
            )}
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <OptionSelect
              value={robotControl.selectedOpMode}
              onChange={select}
              options={options}
              placeholder={robot.opModes.length ? "Choose an OpMode" : "No OpModes"}
              disabled={!robot.opModes.length || running || initialized}
              className="h-11 text-base font-semibold"
            />

            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="lg"
                className="min-w-28"
                disabled={!canInitOrStart}
                onClick={() =>
                  sendCommand(initialized ? Commands.RunOpMode : Commands.InitOpMode, robotControl.selectedOpMode)
                }
              >
                {initialized ? <PlayIcon /> : <ZapIcon />}
                {initialized ? "Start" : "Init"}
              </Button>
              <Button
                size="lg"
                variant="outline"
                disabled={!canStop}
                onClick={() => sendCommand(Commands.InitOpMode, DEFAULT_OP_MODE_NAME)}
              >
                <SquareIcon />
                Stop
              </Button>

              <div className={cn("ml-auto flex min-w-0 items-center gap-2", !isAuto && "opacity-50")}>
                <span className="text-sm text-muted-foreground">Then</span>
                <OptionSelect
                  value={robotControl.queuedOpMode}
                  onChange={(v) => update(() => (robotControl.queuedOpMode = v))}
                  options={teleModes.map((o) => ({ value: o.name, label: o.name }))}
                  placeholder="Nothing"
                  disabled={!isAuto || !teleModes.length}
                  className="w-48"
                />
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="w-72 shrink-0">
          <CardHeader>
            <CardTitle className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              Match timer
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div
              className={cn(
                "font-heading text-5xl leading-none tracking-tighter tabular-nums transition-all",
                timer.start ? "font-medium" : "font-light text-muted-foreground"
              )}
            >
              {timer.formatted}
            </div>
            <div className="flex flex-col gap-2.5">
              {(
                [
                  ["useAuto", "Autonomous · 0:30"],
                  ["useTeleOp", "TeleOp · 2:00"],
                  ["initTeleOp", "Auto → TeleOp"],
                ] as const
              ).map(([key, text]) => (
                <Label key={key} className="flex items-center justify-between font-normal">
                  {text}
                  <Switch
                    checked={timer[key]}
                    onCheckedChange={(checked) => {
                      timer[key] = checked
                      saveTimerSettings()
                    }}
                  />
                </Label>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      <Card className="min-h-0 flex-1 gap-0 py-0">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Telemetry</span>
          {robot.telemetry && <span className="text-xs text-muted-foreground">{lines.length} lines</span>}
        </div>

        {system && (
          <div
            className={cn(
              "flex gap-3 px-4 py-2.5 text-[13px] leading-relaxed",
              system.warning ? "border-b bg-muted" : "bg-foreground text-background"
            )}
          >
            <strong className="shrink-0 pt-px text-[10.5px] tracking-widest uppercase">
              {system.warning ? "Warning" : "Error"}
            </strong>
            <span className="select-text">{system.text}</span>
          </div>
        )}

        <ScrollArea className="min-h-0 flex-1">
          <div className="px-4 pt-3 pb-4 font-mono text-[12.5px] leading-relaxed select-text">
            {lines.length ? (
              lines.map((line, i) => (
                <div key={i} className="break-words whitespace-pre-wrap">
                  {line || " "}
                </div>
              ))
            ) : (
              <div className="font-sans text-muted-foreground">
                {connection.remote ? "No telemetry yet" : "Connect to a robot to see telemetry"}
              </div>
            )}
          </div>
        </ScrollArea>
      </Card>
    </div>
  )
}
