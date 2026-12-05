import { useState } from "react"
import { Link2Icon, Link2OffIcon, RotateCwIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { SidebarTrigger, useSidebar } from "@/components/ui/sidebar"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { connection, robot, sendCommand, Commands, DEFAULT_OP_MODE_NAME, OpModeState } from "@/lib/robocol"
import { RobotState } from "@/lib/robocol/types"
import { update, useStore } from "@/lib/store"

type Mode = "off" | "search" | "idle" | "init" | "run" | "alert"

function robotStatus(): { title: string; detail: string; mode: Mode } {
  if (!connection.active) return { title: "Paused", detail: "Connection turned off", mode: "off" }
  if (!connection.remote) {
    return connection.overridden
      ? { title: "In use", detail: "Another Driver Station is connected to this robot", mode: "off" }
      : { title: "No robot", detail: "Searching over USB and Wi-Fi…", mode: "search" }
  }

  const opMode = robot.activeOpMode !== DEFAULT_OP_MODE_NAME ? robot.activeOpMode : ""
  switch (robot.state) {
    case RobotState.EmergencyStop:
      return { title: "Emergency stop", detail: "Restart the robot to continue", mode: "alert" }
    case RobotState.Init:
      return { title: "Starting", detail: "Robot controller is initializing", mode: "search" }
    case RobotState.NotStarted:
      return { title: "Not started", detail: "", mode: "idle" }
    case RobotState.Stopped:
      return { title: "Stopped", detail: "", mode: "idle" }
    case RobotState.Running:
      if (!opMode) return { title: "Ready", detail: "No OpMode running", mode: "idle" }
      return robot.opModeState === OpModeState.Init
        ? { title: opMode, detail: "Initialized — press Start", mode: "init" }
        : { title: opMode, detail: "Running", mode: "run" }
    default:
      return { title: "Connected", detail: "", mode: "idle" }
  }
}

/** Shape and motion carry the state, not colour. */
function StatusDot({ mode }: { mode: Mode }) {
  return (
    <span
      className={cn(
        "size-3 shrink-0 rounded-full border-2 border-foreground",
        mode === "off" && "border-muted-foreground/50",
        mode === "search" && "animate-spin border-muted-foreground/40 border-t-foreground",
        mode === "init" && "bg-[linear-gradient(90deg,var(--foreground)_50%,transparent_50%)]",
        mode === "run" && "animate-pulse bg-foreground ring-4 ring-foreground/10",
        mode === "alert" && "rotate-45 rounded-[2px] bg-foreground"
      )}
    />
  )
}

function Battery({ volts, connected }: { volts: number; connected: boolean }) {
  const pct = Math.min(100, Math.max(0, ((volts - 11) / 2.5) * 100))
  return (
    <div className={cn("flex items-center gap-2 text-sm font-medium tabular-nums", !connected && "text-muted-foreground")}>
      <span className="relative h-3 w-6 rounded-[3px] border-[1.5px] border-current p-px after:absolute after:top-[2.5px] after:-right-[4px] after:h-1 after:w-[2px] after:rounded-r-sm after:bg-current">
        <span className="block h-full rounded-[1px] bg-current" style={{ width: `${connected ? pct : 0}%` }} />
      </span>
      {connected ? volts.toFixed(2) : "—"} V
    </div>
  )
}

export function StatusHeader() {
  useStore()
  const { state: sidebar } = useSidebar()
  const status = robotStatus()
  const [restarting, setRestarting] = useState(false)

  const canRestart =
    !!connection.remote && [RobotState.Init, RobotState.Running, RobotState.EmergencyStop].includes(robot.state)

  function restart() {
    if (!canRestart || restarting) return
    sendCommand(Commands.RestartRobot)
    setRestarting(true)
    setTimeout(() => setRestarting(false), 1200)
  }

  return (
    <header
      data-tauri-drag-region
      className={cn("flex h-16 shrink-0 items-center gap-3 px-4 transition-[padding]", sidebar === "collapsed" && "pl-24")}
    >
      <SidebarTrigger className="-ml-1" />
      <Separator orientation="vertical" className="mr-1 data-vertical:h-5" />

      <div data-tauri-drag-region className="flex min-w-0 flex-1 items-center gap-3">
        <StatusDot mode={status.mode} />
        <div data-tauri-drag-region className="min-w-0 leading-tight">
          <div data-tauri-drag-region className="truncate font-heading text-base font-semibold tracking-tight">
            {status.title}
          </div>
          {status.detail && (
            <div data-tauri-drag-region className="truncate text-xs text-muted-foreground">
              {status.detail}
            </div>
          )}
        </div>
      </div>

      <Battery volts={robot.batteryLevel} connected={!!connection.remote} />

      <Tooltip>
        <TooltipTrigger
          render={
            <Button variant="ghost" size="icon" disabled={!canRestart} onClick={restart}>
              <RotateCwIcon className={cn(restarting && "animate-spin")} />
            </Button>
          }
        />
        <TooltipContent>Restart robot</TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant={connection.active ? "ghost" : "default"}
              size="icon"
              onClick={() => update(() => (connection.active = !connection.active))}
            >
              {connection.active ? <Link2Icon /> : <Link2OffIcon />}
            </Button>
          }
        />
        <TooltipContent>{connection.active ? "Disconnect" : "Connect"}</TooltipContent>
      </Tooltip>
    </header>
  )
}
