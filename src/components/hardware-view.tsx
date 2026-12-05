import { useState } from "react"
import { ChevronRightIcon, MinusIcon, PlusIcon } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { OptionSelect } from "@/components/option-select"
import { cn } from "@/lib/utils"
import { DeviceFlavor, type DeviceConfiguration } from "@/lib/configuration"
import { robot } from "@/lib/robocol"
import { update } from "@/lib/store"

/* eslint-disable @typescript-eslint/no-explicit-any */

function HardwarePorts({ devices, flavor, ports }: { devices: any[]; flavor: DeviceFlavor; ports: number }) {
  const types = Object.values(robot.deviceList as Record<string, any>)
    .filter((d) => d.flavor === flavor)
    .sort((a, b) => a.name.localeCompare(b.name))

  function setType(port: number, value: string) {
    update(() => {
      const existing = devices.find((d) => d.port == port)
      if (!value) {
        if (existing) devices.splice(devices.indexOf(existing), 1)
      } else if (existing) {
        existing.xmlTag = value
      } else {
        devices.push({ xmlTag: value, flavor, port, children: [], name: "" })
      }
    })
  }

  return (
    <div className="flex flex-col gap-1.5">
      {Array.from({ length: ports }, (_, port) => {
        const device = devices.find((d) => d.port == port)
        const options = types.map((t) => ({ value: t.xmlTag, label: t.name }))
        if (device && !types.some((t) => t.xmlTag === device.xmlTag))
          options.push({ value: device.xmlTag, label: device.xmlTag })
        return (
          <div key={port} className="grid grid-cols-[1.25rem_minmax(0,1fr)_minmax(0,1fr)] items-center gap-2">
            <span
              className={cn(
                "text-center text-xs font-semibold tabular-nums",
                device ? "text-foreground" : "text-muted-foreground"
              )}
            >
              {port}
            </span>
            <OptionSelect
              size="sm"
              value={device?.xmlTag ?? ""}
              onChange={(v) => setType(port, v)}
              options={options}
              placeholder="Empty"
            />
            {device ? (
              <Input
                className="h-7"
                placeholder="Name"
                value={device.name}
                onChange={(e) => update(() => (device.name = e.target.value))}
              />
            ) : (
              <Input className="h-7" placeholder="—" disabled />
            )}
          </div>
        )
      })}
    </div>
  )
}

function Group({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card size="sm" className="break-inside-avoid">
      <CardHeader>
        <CardTitle className="text-sm">{title}</CardTitle>
        {action && <CardAction>{action}</CardAction>}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  )
}

const busMin = (bus: DeviceConfiguration[]) => bus.reduce((m, d) => Math.max(m, d.port! + 1), 0)

function LynxModuleView({ device }: { device: any }) {
  const buses: DeviceConfiguration[][] = [device.i2c0, device.i2c1, device.i2c2, device.i2c3]
  // the editor keys this component by device, so this resets per module
  const [i2cPorts, setI2cPorts] = useState(() => buses.map(busMin))

  return (
    <div className="columns-1 gap-4 space-y-4 lg:columns-2">
      <Group title="Motors">
        <HardwarePorts devices={device.motors} flavor={DeviceFlavor.Motor} ports={4} />
      </Group>
      <Group title="Servos">
        <HardwarePorts devices={device.servos} flavor={DeviceFlavor.Servo} ports={6} />
      </Group>
      <Group title="Digital devices">
        <HardwarePorts devices={device.digital} flavor={DeviceFlavor.DigitalIO} ports={8} />
      </Group>
      <Group title="Analog inputs">
        <HardwarePorts devices={device.analog} flavor={DeviceFlavor.AnalogSensor} ports={4} />
      </Group>
      {i2cPorts.map((count, i) => {
        const min = busMin(buses[i])
        return (
          <Group
            key={i}
            title={`I²C bus ${i}`}
            action={
              <div className="flex gap-1">
                <Button
                  variant="ghost"
                  size="icon-xs"
                  title="Remove a port"
                  disabled={count <= min}
                  onClick={() => setI2cPorts((p) => p.map((c, j) => (j === i ? Math.max(min, c - 1) : c)))}
                >
                  <MinusIcon />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  title="Add a port"
                  onClick={() => setI2cPorts((p) => p.map((c, j) => (j === i ? c + 1 : c)))}
                >
                  <PlusIcon />
                </Button>
              </div>
            }
          >
            {count ? (
              <HardwarePorts devices={buses[i]} flavor={DeviceFlavor.I2C} ports={count} />
            ) : (
              <p className="text-sm text-muted-foreground">No devices. Add a port with +.</p>
            )}
          </Group>
        )
      })}
    </div>
  )
}

function ethernetPlaceholder(serial: string) {
  let split = (serial.split(":")[2] || "127.0.0.1").split(".")
  if (split.length !== 4) split = "127.0.0.1".split(".")
  split[3] = "1"
  return split.join(".")
}

export function HardwareView({ config, path, onOpen }: { config: any; path: number[]; onOpen: (i: number) => void }) {
  let device = config
  for (const i of path) device = device.children[i]

  return (
    <div className="flex flex-col gap-4">
      {device.xmlTag !== "Robot" && (
        <div className="flex max-w-md items-center gap-3">
          <Label className="w-12 shrink-0 text-muted-foreground">Name</Label>
          <Input
            className="h-9 font-medium"
            value={device.name}
            onChange={(e) => update(() => (device.name = e.target.value))}
          />
        </div>
      )}

      {device.xmlTag === "LynxModule" ? (
        <LynxModuleView key={path.join("/")} device={device} />
      ) : device.xmlTag === "ServoHub" ? (
        <div className="max-w-lg">
          <Group title="Servos">
            <HardwarePorts devices={device.children} flavor={DeviceFlavor.Servo} ports={6} />
          </Group>
        </div>
      ) : device.xmlTag === "EthernetDevice" ? (
        <div className="max-w-lg">
          <Group title="IP address">
            <div className="flex flex-col gap-2">
              <Input
                placeholder={ethernetPlaceholder(device.serialNumber)}
                value={device.ipAddress ?? ""}
                onChange={(e) => update(() => (device.ipAddress = e.target.value))}
              />
              <p className="text-xs text-muted-foreground">Enter the IP address of the target device.</p>
            </div>
          </Group>
        </div>
      ) : (
        <Card className="gap-0 py-0">
          <div className="border-b px-4 py-3 text-xs font-medium tracking-wide text-muted-foreground uppercase">
            {device.xmlTag === "Robot" ? "USB devices" : "Modules"}
          </div>
          {device.children.length ? (
            device.children.map((dev: any, i: number) => (
              <div key={i} className="flex items-center gap-3 border-b px-4 py-3 last:border-b-0">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{dev.name}</div>
                  {device.xmlTag === "Robot" && (
                    <div className="truncate font-mono text-xs text-muted-foreground">
                      {dev.xmlTag === "EthernetDevice"
                        ? dev.serialNumber.split(":").slice(1).join(":")
                        : dev.serialNumber}
                    </div>
                  )}
                </div>
                {(device.xmlTag === "Robot" || device.xmlTag === "LynxUsbDevice") && dev.detached && (
                  <Badge variant="outline">Not attached</Badge>
                )}
                <Button variant="outline" size="sm" onClick={() => onOpen(i)}>
                  Configure
                  <ChevronRightIcon />
                </Button>
              </div>
            ))
          ) : (
            <p className="px-4 py-6 text-sm text-muted-foreground">
              {device.xmlTag === "Robot" ? "No devices found. Press Scan to run discovery." : "Nothing here."}
            </p>
          )}
        </Card>
      )}
    </div>
  )
}
