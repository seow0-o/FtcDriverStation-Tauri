// Embeds one of the Control Hub's web servers (Dashboard 8080, Panels 8001),
// over USB (adb-forwarded ports) or Wi-Fi (192.168.43.1).
import { useCallback, useEffect, useRef, useState } from "react"
import { WebviewWindow } from "@tauri-apps/api/webviewWindow"
import { ExternalLinkIcon, Loader2Icon, RotateCwIcon, WifiOffIcon } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { usb, hubUrl, hubVia } from "@/lib/usb"
import { useStore } from "@/lib/store"

interface Page {
  label: string
  path: string
}

let popouts = 0

export function HubPage({
  title,
  port,
  pages = [{ label: title, path: "/" }],
  hint = "",
}: {
  title: string
  port: number
  pages?: Page[]
  hint?: string
}) {
  useStore()
  const [page, setPage] = useState(0)
  const url = hubUrl(port) + pages[page].path
  const via = hubVia(port)
  const address = url.replace("http://", "")

  // probe the server before showing the frame, so an unreachable hub gets a clear message
  const [status, setStatus] = useState<"checking" | "ok" | "down">("checking")
  const [frameUrl, setFrameUrl] = useState("")
  const [frameKey, setFrameKey] = useState(0)
  const probeId = useRef(0)

  const probe = useCallback(async (target: string) => {
    const id = ++probeId.current
    setStatus("checking")
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 3000)
    try {
      await fetch(target, { mode: "no-cors", signal: ctrl.signal, cache: "no-store" })
      if (id !== probeId.current) return
      setFrameUrl(target)
      setStatus("ok")
    } catch {
      if (id === probeId.current) setStatus("down")
    } finally {
      clearTimeout(timer)
    }
  }, [])

  useEffect(() => {
    probe(url)
  }, [url, probe])

  // retry automatically while down (e.g. hub still booting or cable just plugged in)
  useEffect(() => {
    if (status !== "down") return
    const t = setTimeout(() => probe(url), 4000)
    return () => clearTimeout(t)
  }, [status, url, probe])

  function reload() {
    setFrameKey((k) => k + 1)
    probe(url)
  }

  function popOut() {
    new WebviewWindow(`hub-${port}-${Date.now()}-${popouts++}`, {
      url,
      title: `${title} — ${address}`,
      width: 1280,
      height: 820,
    })
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 px-6 pt-1 pb-6">
      <div className="flex h-9 items-center gap-3">
        {pages.length > 1 ? (
          <Tabs value={String(page)} onValueChange={(v) => setPage(Number(v))}>
            <TabsList>
              {pages.map((p, i) => (
                <TabsTrigger key={p.path} value={String(i)} className="px-3">
                  {p.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        ) : (
          <span className="font-heading text-sm font-semibold">{title}</span>
        )}

        <div
          className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg border bg-muted/40 px-2.5 text-sm"
          title={url}
        >
          <Badge variant={via === "USB" ? "default" : "outline"} className="h-5 px-1.5 text-[10px] font-semibold">
            {via}
          </Badge>
          <span className="truncate font-mono text-xs text-muted-foreground">{address}</span>
        </div>

        <Tooltip>
          <TooltipTrigger
            render={
              <Button variant="ghost" size="icon" onClick={reload}>
                <RotateCwIcon />
              </Button>
            }
          />
          <TooltipContent>Reload</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button variant="ghost" size="icon" onClick={popOut}>
                <ExternalLinkIcon />
              </Button>
            }
          />
          <TooltipContent>Open in a new window</TooltipContent>
        </Tooltip>
      </div>

      <div className="relative min-h-0 flex-1 overflow-hidden rounded-xl border bg-card">
        {status === "ok" ? (
          <iframe key={frameKey + frameUrl} src={frameUrl} title={title} className="absolute inset-0 size-full bg-white" />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
            {status === "checking" ? (
              <>
                <Loader2Icon className="size-5 animate-spin text-muted-foreground" />
                <span className="text-sm text-muted-foreground">Connecting to {address}…</span>
              </>
            ) : (
              <>
                <span className="flex size-12 items-center justify-center rounded-full border">
                  <WifiOffIcon className="size-5" />
                </span>
                <strong className="font-heading text-base">Can’t reach {title}</strong>
                <span className="max-w-sm text-sm text-muted-foreground">
                  {usb.status.state === "connected"
                    ? `The hub is on USB, but nothing answered on port ${port}. ${hint}`
                    : "Plug the Control Hub in over USB, or join its Wi-Fi network."}
                </span>
                <Button variant="outline" size="sm" onClick={reload}>
                  Try again
                </Button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
