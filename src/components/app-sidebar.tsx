import {
  ActivityIcon,
  CableIcon,
  Gamepad2Icon,
  Grid3x3Icon,
  KeyboardIcon,
  LayoutDashboardIcon,
  PlayCircleIcon,
  SlidersHorizontalIcon,
  ChartColumnIcon,
  WifiIcon,
  WifiOffIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react"

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { connection } from "@/lib/robocol"
import { usb } from "@/lib/usb"
import { slots, pads, toggleKeyboard, unbind } from "@/lib/gamepads"
import { HUB_ADDRESS } from "@/lib/transport"
import PeerDiscovery from "@/lib/robocol/packets/peerDiscovery"
import { useStore } from "@/lib/store"

export type ViewId = "control" | "graph" | "field" | "config" | "dashboard" | "panels"

const NAV: { group: string; items: { id: ViewId; label: string; icon: LucideIcon }[] }[] = [
  {
    group: "Robot",
    items: [
      { id: "control", label: "Control", icon: PlayCircleIcon },
      { id: "graph", label: "Graph", icon: ActivityIcon },
      { id: "field", label: "Field", icon: Grid3x3Icon },
      { id: "config", label: "Configuration", icon: SlidersHorizontalIcon },
    ],
  },
  {
    group: "Hub",
    items: [
      { id: "dashboard", label: "Dashboard", icon: LayoutDashboardIcon },
      { id: "panels", label: "Panels", icon: ChartColumnIcon },
    ],
  },
]

const pd = new PeerDiscovery()
const VERSION = `SDK ${pd.sdkMajorVersion}.${pd.sdkMinorVersion} · robocol ${pd.robocolVersion}`

function linkInfo() {
  if (connection.remote) {
    const viaUsb = usb.status.state === "connected" && connection.remote === HUB_ADDRESS
    return viaUsb
      ? { icon: CableIcon, title: "USB", detail: "Control Hub", on: true }
      : { icon: WifiIcon, title: "Wi-Fi", detail: connection.remote, on: true }
  }
  if (usb.status.state === "connecting")
    return { icon: CableIcon, title: "Connecting", detail: "Control Hub over USB", on: false }
  if (usb.status.state === "connected")
    return { icon: CableIcon, title: "USB", detail: "Waiting for robot", on: false }
  return {
    icon: WifiOffIcon,
    title: "Not connected",
    detail: usb.status.state === "no-adb" ? "adb not found · Wi-Fi only" : "Plug in a hub or join its Wi-Fi",
    on: false,
  }
}

export function AppSidebar({ view, onSelect }: { view: ViewId; onSelect: (v: ViewId) => void }) {
  useStore()
  const link = linkInfo()

  return (
    <Sidebar variant="inset" collapsible="offcanvas">
      {/* space for the macOS traffic lights; drags the window */}
      <div data-tauri-drag-region className="h-7 shrink-0" />

      <SidebarHeader data-tauri-drag-region className="px-4 pt-2 pb-4">
        <div data-tauri-drag-region className="flex flex-col leading-tight">
          <span data-tauri-drag-region className="text-[10px] font-semibold tracking-[0.2em] text-muted-foreground">
            FTC
          </span>
          <span data-tauri-drag-region className="font-heading text-lg font-semibold tracking-tight">
            Driver Station
          </span>
        </div>
      </SidebarHeader>

      <SidebarContent>
        {NAV.map((section) => (
          <SidebarGroup key={section.group}>
            <SidebarGroupLabel>{section.group}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {section.items.map((item) => (
                  <SidebarMenuItem key={item.id}>
                    <SidebarMenuButton
                      isActive={view === item.id}
                      onClick={() => onSelect(item.id)}
                      className="data-active:bg-primary data-active:text-primary-foreground data-active:hover:bg-primary data-active:hover:text-primary-foreground"
                    >
                      <item.icon />
                      <span>{item.label}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>

      <SidebarFooter className="gap-4 px-3 pb-3">
        <section className="flex flex-col gap-2 border-t pt-3">
          <span className="text-xs font-medium text-muted-foreground">Connection</span>
          <div className="flex items-center gap-2.5">
            <span
              className={cn(
                "flex size-8 shrink-0 items-center justify-center rounded-lg border",
                link.on ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground"
              )}
            >
              <link.icon className="size-4" />
            </span>
            <div className="min-w-0 leading-snug">
              <div className="text-sm font-medium">{link.title}</div>
              <div className="truncate text-xs text-muted-foreground" title={usb.status.error ?? ""}>
                {link.detail}
              </div>
            </div>
          </div>
        </section>

        <section className="flex flex-col gap-1.5 border-t pt-3">
          <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <Gamepad2Icon className="size-3.5" /> Gamepads
          </span>
          {([1, 2] as const).map((user) => {
            const slot = user === 1 ? slots.gamepad1 : slots.gamepad2
            const bound = slot.keyboard || slot.index >= 0
            return (
              <div key={user} className="flex items-center gap-2">
                <span
                  className={cn(
                    "flex size-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold",
                    bound ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground"
                  )}
                >
                  {user}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm" title={slot.name}>
                  {bound ? (
                    slot.name || "Gamepad"
                  ) : (
                    <span className="text-muted-foreground">Start + {user === 1 ? "A" : "B"}</span>
                  )}
                </span>
                {slot.index >= 0 && (
                  <Button variant="ghost" size="icon-xs" title="Unbind" onClick={() => unbind(user)}>
                    <XIcon />
                  </Button>
                )}
                <Button
                  variant={slot.keyboard ? "default" : "ghost"}
                  size="icon-xs"
                  title={`Use the keyboard as gamepad ${user}`}
                  onClick={() => toggleKeyboard(user)}
                >
                  <KeyboardIcon />
                </Button>
              </div>
            )
          })}
          <span className="text-[11px] text-muted-foreground">
            {pads.error
              ? `Controllers unavailable: ${pads.error}`
              : pads.list.length
                ? `${pads.list.length} controller${pads.list.length > 1 ? "s" : ""} detected`
                : "No controllers detected"}
          </span>
        </section>

        <span className="text-[11px] text-muted-foreground">{VERSION}</span>
      </SidebarFooter>
    </Sidebar>
  )
}
