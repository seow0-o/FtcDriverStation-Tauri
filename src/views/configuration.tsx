import { useEffect } from "react"
import { CheckIcon, DownloadIcon, Loader2Icon, PlusIcon, Trash2Icon, UploadIcon, ScanSearchIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import { HardwareView } from "@/components/hardware-view"
import { cn } from "@/lib/utils"
import { Commands, robot, connection, sendCommand } from "@/lib/robocol"
import { confirmAction, showMessage, importConfigFile, exportConfigFile } from "@/lib/dialog"
import {
  chooseName,
  ConfigFileLocation,
  CONTROL_HUB_INTERNAL_ADDRESS,
  DeviceFlavor,
  DiscoveredLynxModuleImuType,
  EXPANSION_HUB_PRODUCT_NUMBER,
  jsonToXML,
  SERVO_HUB_PRODUCT_NUMBER,
  UsbDeviceType,
  validateConfig,
  xmlToJSON,
  type DeviceConfiguration,
  type DiscoveredLynxModule,
  type LynxModule,
  type SerialDevice,
} from "@/lib/configuration"
import { update, useStore } from "@/lib/store"

/* eslint-disable @typescript-eslint/no-explicit-any */

type Editing = { isDirty: boolean; location: ConfigFileLocation; name: string; resourceId?: number }

// Editor state lives outside React so robot responses can mutate it directly.
const ed = {
  editing: null as Editing | null,
  config: null as DeviceConfiguration | null,
  path: [] as number[],
  saved: null as DeviceConfiguration | null,
  scanning: false,
  silentScan: false,
  discovery: [] as string[],
  exporting: null as any,
}

function deviceAt(path: number[]) {
  let device = ed.config!
  for (const i of path) device = device.children[i]
  return device
}

function onConfigurationReceived(xml: string) {
  if (ed.exporting) {
    const name = ed.exporting.name
    ed.exporting = null
    exportConfigFile(name, xml).catch((e) => showMessage(`Export failed: ${e}`))
    return
  }
  update(() => {
    ed.config = xmlToJSON(xml)
    ed.path = []
  })
}

function onScanResponse(devices: { errorMessage: string; map: { key: string; value: UsbDeviceType }[] }) {
  update(() => {
    ed.scanning = false
    ed.discovery = []
    const config = ed.config
    if (!config) return

    const names = config.children.map((dev) => dev.name)
    const next = [...config.children]

    for (const device of devices.map) {
      const childIndex = config.children.findIndex((dev) => (dev as SerialDevice).serialNumber == device.key)

      if (childIndex < 0) {
        let xmlTag = ""
        let name = ""
        switch (device.value) {
          case UsbDeviceType.LynxUsb:
            xmlTag = "LynxUsbDevice"
            name =
              device.key === "(embedded)"
                ? chooseName(names, "Control Hub Portal", "Expansion Hub Portal %d", 0)
                : chooseName(names, undefined, "Expansion Hub Portal %d")
            sendCommand(Commands.DiscoverLynxModules, device.key)
            break
          case UsbDeviceType.Webcam:
            xmlTag = "Webcam"
            name = chooseName(names, undefined, "Webcam %d")
            break
          case UsbDeviceType.Ethernet:
            xmlTag = "EthernetDevice"
            name = "Ethernet Device"
            break
        }
        if (!xmlTag) continue

        const child = {
          xmlTag,
          name,
          serialNumber: device.key,
          flavor: DeviceFlavor.BuiltIn,
          children: [],
        } as unknown as SerialDevice

        if (device.value === UsbDeviceType.Ethernet) {
          let split = (child.serialNumber.split(":")[2] || "127.0.0.1").split(".")
          if (split.length !== 4) split = "127.0.0.1".split(".")
          split[3] = "1"
          child.ipAddress = split.join(".")
        }

        names.push(child.name)
        next.push(child)
        child.detached = false
        if (ed.silentScan) config.children.push(child)
      } else {
        config.children[childIndex].detached = false
      }

      if (device.value === UsbDeviceType.LynxUsb) {
        sendCommand(Commands.DiscoverLynxModules, device.key)
        ed.discovery.push(device.key)
      }
    }

    if (ed.silentScan) {
      for (const child of config.children) if (!next.includes(child)) child.detached = true
    } else {
      config.children = next
    }
  })
}

function onModuleDiscoveryResponse(response: { serialNumber: string; modules: DiscoveredLynxModule[] }) {
  update(() => {
    const index = ed.discovery.indexOf(response.serialNumber)
    if (index >= 0) ed.discovery.splice(index, 1)
    const isSilent = ed.silentScan

    if (!ed.discovery.length && !ed.scanning && ed.editing) {
      if (ed.silentScan) ed.silentScan = false
      else ed.editing.isDirty = true
    }

    const usbModule = ed.config?.children.find(
      (dev) => (dev as SerialDevice).serialNumber == response.serialNumber
    ) as SerialDevice | undefined
    if (!usbModule) return

    const names = usbModule.children.map((dev) => dev.name)
    const modules = [...usbModule.children]

    for (const module of response.modules) {
      const existing = usbModule.children.find((dev) => dev.port == module.moduleAddress)
      if (existing) {
        existing.detached = false
        continue
      }

      const isEmbeddedControlHub =
        usbModule.serialNumber === "(embedded)" &&
        module.revProductNumber === EXPANSION_HUB_PRODUCT_NUMBER &&
        module.isParent &&
        module.moduleAddress === CONTROL_HUB_INTERNAL_ADDRESS

      let device: DeviceConfiguration | null = null

      if (module.revProductNumber === EXPANSION_HUB_PRODUCT_NUMBER) {
        device = {
          xmlTag: "LynxModule",
          name: isEmbeddedControlHub
            ? chooseName(names, "Control Hub", "Expansion Hub %d", 0)
            : chooseName(names, undefined, "Expansion Hub %d", module.moduleAddress),
          port: module.moduleAddress,
          flavor: DeviceFlavor.BuiltIn,
          children: [],
          motors: [],
          servos: [],
          digital: [],
          analog: [],
          i2c0: [],
          i2c1: [],
          i2c2: [],
          i2c3: [],
        } as unknown as LynxModule

        if (module.isParent) usbModule.parentModuleAddress = module.moduleAddress

        if (
          module.imuType === DiscoveredLynxModuleImuType.BNO055 ||
          module.imuType === DiscoveredLynxModuleImuType.BHI260
        ) {
          ;(device as LynxModule).i2c0.push({
            xmlTag: module.imuType == DiscoveredLynxModuleImuType.BNO055 ? "LynxEmbeddedIMU" : "ControlHubImuBHI260AP",
            name: "imu",
            flavor: DeviceFlavor.I2C,
            port: 0,
            children: [],
          })
        }
      } else if (module.revProductNumber === SERVO_HUB_PRODUCT_NUMBER) {
        device = {
          xmlTag: "ServoHub",
          name: chooseName(names, undefined, "Servo Hub %d"),
          flavor: DeviceFlavor.BuiltIn,
          children: [],
        }
      }

      if (device) {
        names.push(device.name)
        modules.push(device)
        if (isSilent) usbModule.children.push(device)
      }
    }

    if (isSilent) {
      for (const module of usbModule.children) if (!modules.includes(module)) module.detached = true
    } else {
      usbModule.children = modules
    }
  })
}

function closeEditor() {
  update(() => {
    ed.editing = null
    ed.config = null
    ed.saved = null
    ed.path = []
  })
}

function open(i: number) {
  update(() => {
    ed.path = [...ed.path, i]
    ed.saved = structuredClone(deviceAt(ed.path))
  })
}

function save() {
  sendCommand(Commands.SaveConfiguration, JSON.stringify(ed.editing) + ";" + jsonToXML(ed.config!))
  closeEditor()
}

async function scan() {
  if (!(await confirmAction("Scan for devices? Unsaved changes may be lost.", "Scan"))) return
  update(() => (ed.scanning = true))
  sendCommand(Commands.Scan)
}

function done() {
  update(() => {
    ed.path = ed.path.slice(0, -1)
    ed.editing!.isDirty = true
  })
}

async function cancel() {
  if (ed.path.length) {
    update(() => {
      const child = ed.path[ed.path.length - 1]
      ed.path = ed.path.slice(0, -1)
      if (ed.saved) deviceAt(ed.path).children[child] = ed.saved
      ed.saved = null
    })
    return
  }
  if (ed.editing!.isDirty && !(await confirmAction("Discard unsaved changes?", "Discard", true))) return
  closeEditor()
}

function startNew() {
  update(() => {
    ed.editing = { isDirty: false, location: ConfigFileLocation.LocalStorage, name: "" }
    ed.config = xmlToJSON("")
    ed.scanning = true
  })
  sendCommand(Commands.Scan)
}

function edit(cfg: any) {
  update(() => {
    ed.editing = cfg
    ed.scanning = ed.silentScan = true
  })
  sendCommand(Commands.RequestParticularConfiguration, cfg)
  sendCommand(Commands.Scan)
}

function exportConfig(cfg: any) {
  ed.exporting = cfg
  sendCommand(Commands.RequestParticularConfiguration, cfg)
}

async function remove(cfg: any, i: number) {
  if (!(await confirmAction(`Delete “${cfg.name}”? This can’t be undone.`, "Delete", true))) return
  sendCommand(Commands.DeleteConfig, cfg)
  update(() => robot.configurations.splice(i, 1))
}

async function importConfig() {
  const file = await importConfigFile().catch((e) => {
    showMessage(`Import failed: ${e}`)
    return null
  })
  if (!file) return
  if (!validateConfig(file.contents)) {
    showMessage("That file is not a valid robot configuration.")
    return
  }
  const meta = { name: file.name, isDirty: true, location: ConfigFileLocation.LocalStorage }
  sendCommand(Commands.SaveConfiguration, JSON.stringify(meta) + ";" + file.contents)
}

function Crumbs() {
  const names: string[] = []
  let device = ed.config!
  for (const i of ed.path) {
    device = device.children[i]
    names.push(device.name)
  }
  const crumbs = [ed.editing!.name || "New configuration", ...names]
  return (
    <nav className="flex min-w-0 items-center gap-1 text-sm">
      {crumbs.map((name, i) => {
        const last = i === crumbs.length - 1
        return (
          <span key={i} className="flex min-w-0 items-center gap-1">
            {i > 0 && <span className="text-muted-foreground">/</span>}
            <button
              disabled={last}
              onClick={() => update(() => (ed.path = ed.path.slice(0, i)))}
              className={cn(
                "truncate rounded px-1.5 py-0.5",
                last ? "font-heading font-semibold" : "text-muted-foreground hover:bg-muted hover:text-foreground"
              )}
            >
              {name}
            </button>
          </span>
        )
      })}
    </nav>
  )
}

export function ConfigurationView() {
  useStore()

  useEffect(() => {
    robot.onConfigurationResponse = onConfigurationReceived
    robot.onScanResponse = onScanResponse
    robot.onModuleDiscoveryResponse = onModuleDiscoveryResponse
    return () => {
      robot.onConfigurationResponse = null
      robot.onScanResponse = null
      robot.onModuleDiscoveryResponse = null
    }
  }, [])

  const busy = ed.scanning || !!ed.discovery.length

  if (ed.editing && ed.config) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex items-center gap-3 px-6 pt-1 pb-4">
          <div className="min-w-0 flex-1">
            <Crumbs />
          </div>
          {!ed.path.length ? (
            <>
              <Input
                className="w-56"
                placeholder="Configuration name"
                value={ed.editing.name}
                onChange={(e) => update(() => (ed.editing!.name = e.target.value))}
              />
              <Button variant="outline" disabled={busy} onClick={scan}>
                {busy ? <Loader2Icon className="animate-spin" /> : <ScanSearchIcon />}
                {busy ? "Scanning…" : "Scan"}
              </Button>
              <Button variant="outline" onClick={cancel}>
                Cancel
              </Button>
              <Button disabled={!ed.editing.name} onClick={save}>
                Save
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={cancel}>
                Cancel
              </Button>
              <Button onClick={done}>Done</Button>
            </>
          )}
        </div>
        <ScrollArea className="min-h-0 flex-1">
          <div className="px-6 pb-6">
            <HardwareView config={ed.config} path={ed.path} onOpen={open} />
          </div>
        </ScrollArea>
      </div>
    )
  }

  if (ed.editing) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3">
        <Loader2Icon className="size-5 animate-spin text-muted-foreground" />
        <span className="text-sm text-muted-foreground">Waiting for configuration from the robot…</span>
        <Button variant="outline" size="sm" onClick={() => update(() => (ed.editing = null))}>
          Cancel
        </Button>
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 px-6 pt-1 pb-6">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h2 className="font-heading text-xl font-semibold tracking-tight">Configurations</h2>
          <p className="text-sm text-muted-foreground">
            Active: <span className="font-medium text-foreground">{robot.activeConfiguration?.name || "None"}</span>
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" disabled={!connection.remote} onClick={importConfig}>
            <UploadIcon />
            Import
          </Button>
          <Button disabled={!connection.remote} onClick={startNew}>
            <PlusIcon />
            New
          </Button>
        </div>
      </div>

      <Card className="min-h-0 gap-0 py-0">
        <ScrollArea className="min-h-0">
          {robot.configurations.length ? (
            robot.configurations.map((cfg: any, i: number) => {
              const isActive = robot.activeConfiguration?.name === cfg.name
              return (
                <div key={cfg.name} className="flex items-center gap-3 border-b px-4 py-3 last:border-b-0">
                  <span
                    className={cn(
                      "flex size-5 shrink-0 items-center justify-center rounded-full border",
                      isActive && "border-primary bg-primary text-primary-foreground"
                    )}
                  >
                    {isActive && <CheckIcon className="size-3" strokeWidth={3} />}
                  </span>
                  <span className={cn("min-w-0 flex-1 truncate text-sm", isActive && "font-semibold")}>
                    {cfg.name}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {!isActive && (
                      <Button variant="outline" size="sm" onClick={() => sendCommand(Commands.ActivateConfig, cfg)}>
                        Activate
                      </Button>
                    )}
                    <Button variant="outline" size="sm" onClick={() => edit(cfg)}>
                      Edit
                    </Button>
                    <Button variant="ghost" size="icon-sm" title="Export" onClick={() => exportConfig(cfg)}>
                      <DownloadIcon />
                    </Button>
                    <Button variant="ghost" size="icon-sm" title="Delete" onClick={() => remove(cfg, i)}>
                      <Trash2Icon />
                    </Button>
                  </div>
                </div>
              )
            })
          ) : (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">
              {connection.remote
                ? "No configurations on this robot yet."
                : "Connect to a robot to manage its configurations."}
            </p>
          )}
        </ScrollArea>
      </Card>
    </div>
  )
}
