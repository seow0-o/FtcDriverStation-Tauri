// Robot pose on a schematic 12 ft × 12 ft field, driven by numeric telemetry keys.
import { useEffect, useRef, useState } from "react"

import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { ScrollArea } from "@/components/ui/scroll-area"
import { OptionSelect, type Option } from "@/components/option-select"
import { telemetryListeners, numericTelemetry } from "@/lib/robocol"
import type Telemetry from "@/lib/robocol/packets/telemetry"

const FIELD = 3.6576 // metres (12 ft)
const ROBOT = 0.4572 // 18 in
const TRAIL = 240

const UNITS: Option[] = [
  { value: "0.001", label: "mm" },
  { value: "0.01", label: "cm" },
  { value: "1", label: "m" },
  { value: "0.0254", label: "in" },
]
const AXES = [
  { axis: "x", title: "X position", dirs: [["Right", 1], ["Left", -1]] },
  { axis: "y", title: "Y position", dirs: [["Up", 1], ["Down", -1]] },
] as const
const ORIGINS: Record<string, [number, number]> = {
  center: [0, 0],
  "bottom-left": [-FIELD / 2, -FIELD / 2],
  "bottom-right": [FIELD / 2, -FIELD / 2],
  "top-left": [-FIELD / 2, FIELD / 2],
  "top-right": [FIELD / 2, FIELD / 2],
}

type Axis = { key: string; unit: number; dir: number }
type Config = { origin: string; front: number; x: Axis; y: Axis; heading: Axis; trail: boolean }

const DEFAULTS: Config = {
  origin: "center",
  front: 0,
  x: { key: "", unit: 0.0254, dir: 1 },
  y: { key: "", unit: 0.0254, dir: 1 },
  heading: { key: "", unit: Math.PI / 180, dir: 1 },
  trail: true,
}

function loadConfig(): Config {
  try {
    return { ...structuredClone(DEFAULTS), ...JSON.parse(localStorage.getItem("field.config") || "{}") }
  } catch {
    return structuredClone(DEFAULTS)
  }
}

// Module-level so the pose keeps tracking while another view is open.
let config = loadConfig()
let keys: string[] = []
let pose = { x: 0, y: 0, h: 0, t: 0 }
let prev = { ...pose }
let trail: { x: number; y: number }[] = []
let hasPose = false

function onTelemetry(packet: Telemetry) {
  const data = numericTelemetry(packet)
  const names = Object.keys(data).sort()
  if (names.join("\n") !== keys.join("\n")) keys = names

  const { x, y, heading } = config
  if (!(x.key in data) && !(y.key in data) && !(heading.key in data)) return

  prev = { ...pose }
  pose = {
    x: x.key in data ? data[x.key] * x.unit * x.dir : pose.x,
    y: y.key in data ? data[y.key] * y.unit * y.dir : pose.y,
    h: heading.key in data ? data[heading.key] * heading.unit * heading.dir : pose.h,
    t: Date.now(),
  }
  if (!hasPose) prev = { ...pose }
  hasPose = true
  trail.push({ x: pose.x, y: pose.y })
  if (trail.length > TRAIL) trail.shift()
}
telemetryListeners.add(onTelemetry)

const fmt = (v: number) => (v / 0.0254).toFixed(1)

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{title}</span>
      {children}
    </section>
  )
}

export function FieldView({ visible }: { visible: boolean }) {
  const [cfg, setCfg] = useState(config)
  const [snapshot, setSnapshot] = useState({ keys, hasPose, x: 0, y: 0, h: 0 })
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const visibleRef = useRef(visible)
  useEffect(() => {
    visibleRef.current = visible
  }, [visible])

  function set(mutate: (c: Config) => void) {
    const next = structuredClone(config)
    mutate(next)
    config = next
    localStorage.setItem("field.config", JSON.stringify(next))
    setCfg(next)
  }

  useEffect(() => {
    if (!visible) return
    const id = setInterval(
      () =>
        setSnapshot((s) =>
          s.keys === keys && s.hasPose === hasPose && s.x === pose.x && s.y === pose.y && s.h === pose.h
            ? s
            : { keys, hasPose, x: pose.x, y: pose.y, h: pose.h }
        ),
      150
    )
    return () => clearInterval(id)
  }, [visible])

  useEffect(() => {
    const wrap = wrapRef.current!
    const canvas = canvasRef.current!
    let size = 0,
      dpr = 1
    const resize = () => {
      const r = wrap.getBoundingClientRect()
      size = Math.max(10, Math.min(r.width, r.height))
      dpr = window.devicePixelRatio || 1
      canvas.style.width = canvas.style.height = size + "px"
      canvas.width = canvas.height = Math.round(size * dpr)
    }
    const ro = new ResizeObserver(resize)
    ro.observe(wrap)

    let raf = 0
    const frame = () => {
      raf = requestAnimationFrame(frame)
      if (!visibleRef.current || !size) return
      const css = getComputedStyle(document.documentElement)
      const v = (name: string) => css.getPropertyValue(name).trim()
      const fg = v("--foreground"),
        line = v("--border"),
        muted = v("--muted-foreground"),
        bg = v("--card")

      const ctx = canvas.getContext("2d")!
      const s = size / FIELD
      const [ox, oy] = ORIGINS[config.origin] ?? [0, 0]
      const toPx = (x: number, y: number) => [size / 2 + (ox + x) * s, size / 2 - (oy + y) * s]

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, size, size)

      ctx.lineWidth = 1
      ctx.strokeStyle = line
      for (let i = 1; i < 6; i++) {
        const p = Math.round((i * size) / 6) + 0.5
        ctx.beginPath()
        ctx.moveTo(p, 0)
        ctx.lineTo(p, size)
        ctx.stroke()
        ctx.beginPath()
        ctx.moveTo(0, p)
        ctx.lineTo(size, p)
        ctx.stroke()
      }
      const [ax, ay] = toPx(0, 0)
      ctx.strokeStyle = muted
      ctx.setLineDash([4, 4])
      ctx.beginPath()
      ctx.moveTo(Math.round(ax) + 0.5, 0)
      ctx.lineTo(Math.round(ax) + 0.5, size)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(0, Math.round(ay) + 0.5)
      ctx.lineTo(size, Math.round(ay) + 0.5)
      ctx.stroke()
      ctx.setLineDash([])
      ctx.strokeStyle = fg
      ctx.lineWidth = 2
      ctx.strokeRect(1, 1, size - 2, size - 2)

      ctx.fillStyle = muted
      ctx.font = "10px Inter, -apple-system, sans-serif"
      ctx.fillText("+X", size - 20, ay - 6)
      ctx.fillText("+Y", ax + 6, 14)

      if (!hasPose) return

      // interpolate between the last two telemetry samples
      let k = pose.t > prev.t ? (Date.now() - pose.t) / (pose.t - prev.t) : 1
      k = Math.max(0, Math.min(1, k))
      const x = prev.x + (pose.x - prev.x) * k
      const y = prev.y + (pose.y - prev.y) * k
      const h = prev.h + (pose.h - prev.h) * k

      if (config.trail && trail.length > 1) {
        ctx.strokeStyle = muted
        ctx.lineWidth = 1.5
        ctx.beginPath()
        trail.forEach((p, i) => {
          const [px, py] = toPx(p.x, p.y)
          if (i) ctx.lineTo(px, py)
          else ctx.moveTo(px, py)
        })
        ctx.stroke()
      }

      const [rx, ry] = toPx(x, y)
      const r = ROBOT * s
      ctx.save()
      ctx.translate(rx, ry)
      ctx.rotate(-h - config.front)
      ctx.fillStyle = bg
      ctx.strokeStyle = fg
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.roundRect(-r / 2, -r / 2, r, r, 4)
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = fg
      ctx.beginPath()
      ctx.moveTo(0, -r / 2 + 2)
      ctx.lineTo(r * 0.22, -r / 2 + r * 0.32)
      ctx.lineTo(-r * 0.22, -r / 2 + r * 0.32)
      ctx.closePath()
      ctx.fill()
      ctx.restore()
    }
    raf = requestAnimationFrame(frame)
    return () => {
      ro.disconnect()
      cancelAnimationFrame(raf)
    }
  }, [])

  const keyOptions = (current: string): Option[] => [
    ...snapshot.keys.map((k) => ({ value: k, label: k })),
    ...(current && !snapshot.keys.includes(current) ? [{ value: current, label: current }] : []),
  ]

  return (
    <div className="flex min-h-0 flex-1 gap-4 px-6 pt-1 pb-6">
      <div ref={wrapRef} className="relative flex min-w-0 flex-1 items-center justify-center">
        <canvas ref={canvasRef} className="rounded-sm bg-card" />
        {!snapshot.hasPose && (
          <div className="pointer-events-none absolute rounded-md bg-background/80 px-3 py-1.5 text-sm text-muted-foreground">
            Pick telemetry keys for X, Y and heading →
          </div>
        )}
      </div>

      <Card className="w-72 shrink-0 py-0">
        <ScrollArea className="min-h-0 flex-1">
          <CardContent className="flex flex-col gap-5 py-4">
            {snapshot.hasPose && (
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    ["X", fmt(snapshot.x), "in"],
                    ["Y", fmt(snapshot.y), "in"],
                    ["H", ((snapshot.h * 180) / Math.PI).toFixed(1), "°"],
                  ] as const
                ).map(([name, value, unit]) => (
                  <div key={name} className="flex flex-col rounded-lg border px-2.5 py-2">
                    <span className="text-[10px] font-medium text-muted-foreground">{name}</span>
                    <span className="text-base font-semibold tabular-nums">
                      {value}
                      <span className="ml-0.5 text-xs font-normal text-muted-foreground">{unit}</span>
                    </span>
                  </div>
                ))}
              </div>
            )}

            {AXES.map(({ axis, title, dirs }) => (
              <Section key={axis} title={title}>
                <OptionSelect
                  value={cfg[axis].key}
                  onChange={(v) => set((c) => (c[axis].key = v))}
                  options={keyOptions(cfg[axis].key)}
                  placeholder="Telemetry key…"
                />
                <div className="grid grid-cols-2 gap-2">
                  <OptionSelect
                    value={String(cfg[axis].unit)}
                    onChange={(v) => set((c) => (c[axis].unit = Number(v)))}
                    options={UNITS}
                  />
                  <OptionSelect
                    value={String(cfg[axis].dir)}
                    onChange={(v) => set((c) => (c[axis].dir = Number(v)))}
                    options={dirs.map(([name, d]) => ({ value: String(d), label: `+ is ${name}` }))}
                  />
                </div>
              </Section>
            ))}

            <Section title="Heading">
              <OptionSelect
                value={cfg.heading.key}
                onChange={(v) => set((c) => (c.heading.key = v))}
                options={keyOptions(cfg.heading.key)}
                placeholder="Telemetry key…"
              />
              <div className="grid grid-cols-2 gap-2">
                <OptionSelect
                  value={String(cfg.heading.unit)}
                  onChange={(v) => set((c) => (c.heading.unit = Number(v)))}
                  options={[
                    { value: String(Math.PI / 180), label: "degrees" },
                    { value: "1", label: "radians" },
                  ]}
                />
                <OptionSelect
                  value={String(cfg.heading.dir)}
                  onChange={(v) => set((c) => (c.heading.dir = Number(v)))}
                  options={[
                    { value: "1", label: "CCW" },
                    { value: "-1", label: "CW" },
                  ]}
                />
              </div>
            </Section>

            <Section title="Field">
              <OptionSelect
                value={cfg.origin}
                onChange={(v) => set((c) => (c.origin = v))}
                options={[
                  { value: "center", label: "Origin: center" },
                  { value: "bottom-left", label: "Origin: bottom left" },
                  { value: "bottom-right", label: "Origin: bottom right" },
                  { value: "top-left", label: "Origin: top left" },
                  { value: "top-right", label: "Origin: top right" },
                ]}
              />
              <OptionSelect
                value={String(cfg.front)}
                onChange={(v) => set((c) => (c.front = Number(v)))}
                options={[
                  { value: "0", label: "0° faces +Y" },
                  { value: String(-Math.PI / 2), label: "0° faces +X" },
                  { value: String(Math.PI), label: "0° faces −Y" },
                  { value: String(Math.PI / 2), label: "0° faces −X" },
                ]}
              />
              <div className="flex items-center justify-between pt-1">
                <Label className="font-normal">
                  <Checkbox checked={cfg.trail} onCheckedChange={(c) => set((x) => (x.trail = !!c))} />
                  Show path
                </Label>
                {snapshot.hasPose && (
                  <Button variant="outline" size="xs" onClick={() => (trail = [])}>
                    Clear path
                  </Button>
                )}
              </div>
            </Section>
          </CardContent>
        </ScrollArea>
      </Card>
    </div>
  )
}
