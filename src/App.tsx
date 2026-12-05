import { useEffect, useState } from "react"
import { TriangleAlertIcon } from "lucide-react"

import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { TooltipProvider } from "@/components/ui/tooltip"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ScrollArea } from "@/components/ui/scroll-area"
import { AppSidebar, type ViewId } from "@/components/app-sidebar"
import { StatusHeader } from "@/components/status-header"
import { ControlView } from "@/views/control"
import { GraphView } from "@/views/graph"
import { FieldView } from "@/views/field"
import { ConfigurationView } from "@/views/configuration"
import { HubPage } from "@/views/hub-page"
import { cn } from "@/lib/utils"
import { start, robot } from "@/lib/robocol"
import { robocolError } from "@/lib/transport"
import { update, useStore } from "@/lib/store"

start()

const VIEWS: ViewId[] = ["control", "graph", "field", "config", "dashboard", "panels"]
const savedView = localStorage.getItem("view") as ViewId | null

/** Keeps a view mounted once visited, hiding it while another view is open. */
function Keep({ show, children }: { show: boolean; children: React.ReactNode }) {
  return <div className={cn("flex min-h-0 flex-1 flex-col", !show && "hidden")}>{children}</div>
}

export function App() {
  useStore()
  const [view, setView] = useState<ViewId>(savedView && VIEWS.includes(savedView) ? savedView : "control")
  const [visited, setVisited] = useState<Set<ViewId>>(() => new Set([view]))
  const [sidebarOpen, setSidebarOpen] = useState(localStorage.getItem("sidebar") !== "closed")
  const [udpError, setUdpError] = useState<string | null>(null)

  useEffect(() => {
    robocolError().then(setUdpError)
  }, [])

  function select(next: ViewId) {
    setView(next)
    localStorage.setItem("view", next)
    setVisited((v) => (v.has(next) ? v : new Set(v).add(next)))
  }

  return (
    <TooltipProvider delay={400}>
      <SidebarProvider
        open={sidebarOpen}
        onOpenChange={(open) => {
          setSidebarOpen(open)
          localStorage.setItem("sidebar", open ? "open" : "closed")
        }}
        className="h-svh overflow-hidden"
      >
        <AppSidebar view={view} onSelect={select} />

        <SidebarInset className="min-h-0 min-w-0 overflow-hidden">
          <StatusHeader />

          {udpError && (
            <div className="mx-6 mb-3 flex items-center gap-2 rounded-lg bg-foreground px-3 py-2 text-xs font-medium text-background">
              <TriangleAlertIcon className="size-3.5 shrink-0" />
              {udpError}
            </div>
          )}

          <div className="flex min-h-0 flex-1 flex-col">
            {view === "control" && <ControlView />}
            {view === "config" && <ConfigurationView />}

            {/* kept mounted so graph history and field position keep drawing smoothly */}
            <Keep show={view === "graph"}>
              <GraphView visible={view === "graph"} />
            </Keep>
            <Keep show={view === "field"}>
              <FieldView visible={view === "field"} />
            </Keep>

            {visited.has("dashboard") && (
              <Keep show={view === "dashboard"}>
                <HubPage
                  title="Dashboard"
                  port={8080}
                  pages={[
                    { label: "RC Console", path: "/" },
                    { label: "FTC Dashboard", path: "/dash" },
                  ]}
                />
              </Keep>
            )}
            {visited.has("panels") && (
              <Keep show={view === "panels"}>
                <HubPage
                  title="Panels"
                  port={8001}
                  hint="Panels runs from your TeamCode; make sure it is installed."
                />
              </Keep>
            )}
          </div>
        </SidebarInset>
      </SidebarProvider>

      <Dialog open={!!robot.stackTrace} onOpenChange={(open) => !open && update(() => (robot.stackTrace = null))}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Uncaught exception</DialogTitle>
            <DialogDescription>The robot controller reported a crash in your OpMode.</DialogDescription>
          </DialogHeader>
          <ScrollArea className="max-h-[60vh] rounded-lg border bg-muted/40">
            <pre className="p-4 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap select-text">
              {robot.stackTrace}
            </pre>
          </ScrollArea>
        </DialogContent>
      </Dialog>
    </TooltipProvider>
  )
}

export default App
