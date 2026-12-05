// Live plot of numeric telemetry. Monochrome: series differ by dash pattern and weight.
import { useEffect, useRef, useState } from "react"
import { PauseIcon, PlayIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { ScrollArea } from "@/components/ui/scroll-area"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { cn } from "@/lib/utils"
import { telemetryListeners, numericTelemetry } from "@/lib/robocol"
import type Telemetry from "@/lib/robocol/packets/telemetry"

const HISTORY = 120e3
const STYLES: { dash: number[]; width: number }[] = [
  { dash: [], width: 2 },
  { dash: [7, 4], width: 2 },
  { dash: [2, 3], width: 2 },
  { dash: [12, 3, 2, 3], width: 1.75 },
  { dash: [], width: 1 },
  { dash: [4, 4], width: 1 },
]
const WINDOWS: [number, string][] = [
  [10e3, "10s"],
  [30e3, "30s"],
  [60e3, "1m"],
  [120e3, "2m"],
]

interface Series {
  key: string
  style: number
  enabled: boolean
}
type Point = { t: number; v: number }
type Readout = { time: string; values: { key: string; style: number; v: number }[] }

// Module-level so history survives view switches.
const store = new Map<string, Point[]>()
let seriesMeta: Series[] = []
let pausedAtGlobal: number | null = null

function onTelemetry(packet: Telemetry) {
  const now = Date.now()
  const data = numericTelemetry(packet)
  for (const key in data) {
    let points = store.get(key)
    if (!points) {
      store.set(key, (points = []))
      const enabled = seriesMeta.filter((s) => s.enabled).length < 3
      seriesMeta = [...seriesMeta, { key, style: seriesMeta.length % STYLES.length, enabled }]
    }
    points.push({ t: now, v: data[key] })
  }
  const cutoff = (pausedAtGlobal ?? now) - HISTORY
  for (const points of store.values()) {
    let drop = 0
    while (drop < points.length && points[drop].t < cutoff) drop++
    if (drop) points.splice(0, drop)
  }
}
telemetryListeners.add(onTelemetry)

function setEnabled(key: string, enabled: boolean) {
  seriesMeta = seriesMeta.map((s) => (s.key === key ? { ...s, enabled } : s))
  return seriesMeta
}

function clearHistory() {
  store.clear()
  seriesMeta = []
}

function niceStep(range: number, target: number) {
  const raw = range / target
  const mag = Math.pow(10, Math.floor(Math.log10(raw)))
  const norm = raw / mag
  return (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag
}

function Swatch({ style }: { style: number }) {
  const s = STYLES[style]
  return (
    <svg viewBox="0 0 28 8" className="h-2 w-7 shrink-0 stroke-foreground">
      <line x1="1" y1="4" x2="27" y2="4" strokeDasharray={s.dash.join(" ") || undefined} strokeWidth={s.width} />
    </svg>
  )
}

const latest = (key: string) => {
  const pts = store.get(key)
  return pts?.length ? pts[pts.length - 1].v : null
}

export function GraphView({ visible }: { visible: boolean }) {
  const [series, setSeries] = useState(seriesMeta)
  const [windowMs, setWindowMs] = useState(() => Number(localStorage.getItem("graph.window")) || 30e3)
  const [pausedAt, setPausedAt] = useState<number | null>(pausedAtGlobal)
  const [readout, setReadout] = useState<Readout | null>(null)
  const [, setTick] = useState(0)

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const hover = useRef<{ x: number; y: number } | null>(null)
  const size = useRef({ width: 0, height: 0, dpr: 1 })
  const live = useRef({ series, windowMs, pausedAt, visible })
  useEffect(() => {
    live.current = { series, windowMs, pausedAt, visible }
  })

  useEffect(() => localStorage.setItem("graph.window", String(windowMs)), [windowMs])
  useEffect(() => {
    pausedAtGlobal = pausedAt
  }, [pausedAt])

  // pick up new series and refresh legend values a few times a second
  useEffect(() => {
    if (!visible) return
    const id = setInterval(() => {
      setSeries((s) => (s.length !== seriesMeta.length ? seriesMeta : s))
      setTick((n) => n + 1)
    }, 250)
    return () => clearInterval(id)
  }, [visible])

  useEffect(() => {
    const wrap = wrapRef.current!
    const canvas = canvasRef.current!
    const resize = () => {
      const rect = wrap.getBoundingClientRect()
      const dpr = window.devicePixelRatio || 1
      size.current = { width: rect.width, height: rect.height, dpr }
      canvas.width = Math.max(1, Math.round(rect.width * dpr))
      canvas.height = Math.max(1, Math.round(rect.height * dpr))
    }
    const ro = new ResizeObserver(resize)
    ro.observe(wrap)

    let raf = 0
    let lastReadout = ""
    const frame = () => {
      raf = requestAnimationFrame(frame)
      const { series, windowMs, pausedAt, visible } = live.current
      const { width, height, dpr } = size.current
      if (!visible || !width || !height) return

      const css = getComputedStyle(document.documentElement)
      const v = (name: string) => css.getPropertyValue(name).trim()
      const fg = v("--foreground"),
        muted = v("--muted-foreground"),
        line = v("--border"),
        bg = v("--background")

      const ctx = canvas.getContext("2d")!
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, width, height)

      const pad = { l: 56, r: 16, t: 14, b: 26 }
      const w = width - pad.l - pad.r,
        h = height - pad.t - pad.b
      const end = pausedAt ?? Date.now()
      const start = end - windowMs

      const enabled = series.filter((s) => s.enabled)
      let min = Infinity,
        max = -Infinity
      for (const s of enabled) {
        for (const p of store.get(s.key) ?? []) {
          if (p.t < start) continue
          if (p.v < min) min = p.v
          if (p.v > max) max = p.v
        }
      }
      if (!isFinite(min)) {
        min = -1
        max = 1
      }
      if (min === max) {
        min -= 1
        max += 1
      }
      const span = max - min
      min -= span * 0.08
      max += span * 0.08

      const xOf = (t: number) => pad.l + ((t - start) / windowMs) * w
      const yOf = (val: number) => pad.t + (1 - (val - min) / (max - min)) * h

      ctx.font = "11px Inter, -apple-system, sans-serif"
      ctx.textBaseline = "middle"
      ctx.lineWidth = 1
      ctx.fillStyle = muted
      ctx.textAlign = "right"
      const step = niceStep(max - min, Math.max(2, h / 48))
      for (let val = Math.ceil(min / step) * step; val <= max; val += step) {
        const y = Math.round(yOf(val)) + 0.5
        ctx.strokeStyle = Math.abs(val) < step / 1e6 ? muted : line
        ctx.beginPath()
        ctx.moveTo(pad.l, y)
        ctx.lineTo(pad.l + w, y)
        ctx.stroke()
        ctx.fillText(+val.toPrecision(6) + "", pad.l - 10, y)
      }

      const tStep = windowMs <= 10e3 ? 1e3 : windowMs <= 30e3 ? 5e3 : windowMs <= 60e3 ? 10e3 : 20e3
      ctx.textAlign = "center"
      ctx.textBaseline = "top"
      for (let t = Math.ceil(start / tStep) * tStep; t <= end; t += tStep) {
        const x = Math.round(xOf(t)) + 0.5
        ctx.strokeStyle = line
        ctx.beginPath()
        ctx.moveTo(x, pad.t)
        ctx.lineTo(x, pad.t + h)
        ctx.stroke()
        ctx.fillText(`-${Math.round((end - t) / 1000)}s`, x, pad.t + h + 8)
      }

      ctx.save()
      ctx.beginPath()
      ctx.rect(pad.l, pad.t, w, h)
      ctx.clip()
      ctx.strokeStyle = fg
      ctx.lineJoin = "round"
      for (const s of enabled) {
        const style = STYLES[s.style]
        ctx.setLineDash(style.dash)
        ctx.lineWidth = style.width
        ctx.beginPath()
        let first = true
        for (const p of store.get(s.key) ?? []) {
          if (p.t < start - 1000) continue
          const x = xOf(p.t),
            y = yOf(p.v)
          if (first) {
            ctx.moveTo(x, y)
            first = false
          } else ctx.lineTo(x, y)
        }
        ctx.stroke()
      }
      ctx.setLineDash([])
      ctx.restore()

      const hv = hover.current
      let next: Readout | null = null
      if (hv && hv.x >= pad.l && hv.x <= pad.l + w) {
        const t = start + ((hv.x - pad.l) / w) * windowMs
        ctx.strokeStyle = muted
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(Math.round(hv.x) + 0.5, pad.t)
        ctx.lineTo(Math.round(hv.x) + 0.5, pad.t + h)
        ctx.stroke()

        const values: Readout["values"] = []
        for (const s of enabled) {
          let best: Point | null = null,
            bestD = Infinity
          for (const p of store.get(s.key) ?? []) {
            const d = Math.abs(p.t - t)
            if (d < bestD) {
              bestD = d
              best = p
            }
          }
          if (best && bestD < windowMs / 20) {
            values.push({ key: s.key, style: s.style, v: best.v })
            ctx.fillStyle = bg
            ctx.strokeStyle = fg
            ctx.lineWidth = 2
            ctx.beginPath()
            ctx.arc(xOf(best.t), yOf(best.v), 3.5, 0, Math.PI * 2)
            ctx.fill()
            ctx.stroke()
          }
        }
        next = { time: `-${((end - t) / 1000).toFixed(1)}s`, values }
      }
      const key = JSON.stringify(next)
      if (key !== lastReadout) {
        lastReadout = key
        setReadout(next)
      }
    }
    raf = requestAnimationFrame(frame)
    return () => {
      ro.disconnect()
      cancelAnimationFrame(raf)
    }
  }, [])

  function toggle(key: string, enabled: boolean) {
    setSeries(setEnabled(key, enabled))
  }

  function clear() {
    clearHistory()
    setSeries([])
    setReadout(null)
  }

  return (
    <div className="flex min-h-0 flex-1 gap-4 px-6 pt-1 pb-6">
      <aside className="flex w-64 shrink-0 flex-col rounded-xl border bg-card">
        <div className="flex h-11 items-center justify-between border-b px-4">
          <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Series</span>
          {series.length > 0 && (
            <Button variant="ghost" size="xs" onClick={clear}>
              Clear
            </Button>
          )}
        </div>
        <ScrollArea className="min-h-0 flex-1">
          <div className="flex flex-col p-2">
            {series.length ? (
              series.map((s) => (
                <label
                  key={s.key}
                  className={cn(
                    "flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-sm hover:bg-muted",
                    !s.enabled && "text-muted-foreground"
                  )}
                >
                  <Checkbox checked={s.enabled} onCheckedChange={(c) => toggle(s.key, !!c)} />
                  <Swatch style={s.style} />
                  <span className="min-w-0 flex-1 truncate" title={s.key}>
                    {s.key}
                  </span>
                  <span className="font-mono text-xs tabular-nums">{latest(s.key)?.toFixed(3) ?? ""}</span>
                </label>
              ))
            ) : (
              <p className="p-2 text-sm leading-relaxed text-muted-foreground">
                Numeric telemetry appears here. Use{" "}
                <code className="font-mono text-xs text-foreground">telemetry.addData("name", value)</code>.
              </p>
            )}
          </div>
        </ScrollArea>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex h-9 items-center gap-3">
          <ToggleGroup
            variant="outline"
            size="sm"
            value={[String(windowMs)]}
            onValueChange={(v: string[]) => v[0] && setWindowMs(Number(v[0]))}
          >
            {WINDOWS.map(([ms, text]) => (
              <ToggleGroupItem key={ms} value={String(ms)} className="px-3">
                {text}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <Button variant="outline" size="sm" onClick={() => setPausedAt(pausedAt ? null : Date.now())}>
            {pausedAt ? <PlayIcon /> : <PauseIcon />}
            {pausedAt ? "Resume" : "Pause"}
          </Button>
          {readout && (
            <div className="ml-auto flex min-w-0 items-center gap-4 overflow-hidden text-sm">
              <span className="text-muted-foreground tabular-nums">{readout.time}</span>
              {readout.values.map((r) => (
                <span key={r.key} className="flex items-center gap-1.5" title={r.key}>
                  <Swatch style={r.style} />
                  <span className="font-mono tabular-nums">{r.v.toFixed(3)}</span>
                </span>
              ))}
            </div>
          )}
        </div>

        <div
          ref={wrapRef}
          className="relative min-h-0 flex-1 rounded-xl border bg-card"
          onMouseMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            hover.current = { x: e.clientX - r.left, y: e.clientY - r.top }
          }}
          onMouseLeave={() => (hover.current = null)}
        >
          <canvas ref={canvasRef} className="absolute inset-0 size-full" />
        </div>
      </section>
    </div>
  )
}
