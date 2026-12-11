import { Capacitor } from '@capacitor/core'
import { BleClient, type BleService } from '@capacitor-community/bluetooth-le'
import { reactive, readonly } from 'vue'
import {
  UUID_SERVICE_NINEBOT,
  UUID_SERVICE_NORDIC,
} from './protocol/vendor/constants'
import {
  appActive,
  initializeAppLifecycle,
  onAppActivityChange,
} from './appLifecycle'

export const isNativeApp = Capacitor.isNativePlatform()
type BluetoothStatus =
  'idle' | 'initializing' | 'ready' | 'off' | 'denied' | 'unsupported' | 'error'
const state = reactive({ status: 'idle' as BluetoothStatus, message: '' })
export const nativeBluetoothState = readonly(state)
let initialized = false
let initialization: Promise<boolean> | null = null
let installed = false

function updateEnabled(enabled: boolean) {
  state.status = enabled ? 'ready' : 'off'
  state.message = enabled
    ? ''
    : '蓝牙已关闭或未授权。请在系统设置中开启蓝牙并允许本应用访问。'
}

export function refreshNativeBluetooth(): Promise<boolean> {
  if (!isNativeApp) return Promise.resolve(!!navigator.bluetooth)
  if (initialization) return initialization
  initialization = (async () => {
    state.status = 'initializing'
    state.message = '正在准备蓝牙连接…'
    try {
      if (!initialized) {
        await BleClient.initialize()
        await BleClient.startEnabledNotifications(updateEnabled)
        initialized = true
      }
      const enabled = await BleClient.isEnabled()
      updateEnabled(enabled)
      return enabled
    } catch (error) {
      const message = (error as Error).message ?? String(error)
      if (/permission|denied|unauthorized/i.test(message)) {
        state.status = 'denied'
        state.message =
          '蓝牙权限未开启。请在系统设置中允许「FZ110仪表」访问蓝牙，返回后会自动重试。'
      } else if (/unsupported/i.test(message)) {
        state.status = 'unsupported'
        state.message =
          '当前设备不支持蓝牙。iOS 模拟器无法连接车辆，请在真机上使用。'
      } else {
        state.status = 'error'
        state.message = `蓝牙初始化失败：${message}。可以点击重试。`
      }
      throw error
    } finally {
      initialization = null
    }
  })()
  return initialization
}

export async function openNativeBluetoothSettings() {
  await BleClient.openAppSettings()
}

const SCAN_MS = 4000

const norm = (uuid: string) => uuid.toLowerCase()

class NativeCharacteristic extends EventTarget {
  value: DataView | null = null

  constructor(
    private server: NativeServer,
    private serviceUuid: string,
    readonly uuid: string,
    readonly properties: {
      write: boolean
      writeWithoutResponse: boolean
      notify: boolean
      read: boolean
    },
  ) {
    super()
  }

  private view(data: BufferSource) {
    if (data instanceof DataView) return data
    if (ArrayBuffer.isView(data))
      return new DataView(data.buffer, data.byteOffset, data.byteLength)
    return new DataView(data)
  }

  writeValue(data: BufferSource) {
    return this.properties.write
      ? this.writeValueWithResponse(data)
      : this.writeValueWithoutResponse(data)
  }

  writeValueWithResponse(data: BufferSource) {
    return BleClient.write(
      this.server.device.id,
      this.serviceUuid,
      this.uuid,
      this.view(data),
    )
  }

  writeValueWithoutResponse(data: BufferSource) {
    return BleClient.writeWithoutResponse(
      this.server.device.id,
      this.serviceUuid,
      this.uuid,
      this.view(data),
    )
  }

  async startNotifications() {
    await BleClient.startNotifications(
      this.server.device.id,
      this.serviceUuid,
      this.uuid,
      (value) => {
        this.value = value
        this.dispatchEvent(new Event('characteristicvaluechanged'))
      },
    )
    return this
  }

  async stopNotifications() {
    await BleClient.stopNotifications(
      this.server.device.id,
      this.serviceUuid,
      this.uuid,
    )
    return this
  }
}

class NativeService {
  readonly uuid: string
  private chars: NativeCharacteristic[]

  constructor(server: NativeServer, raw: BleService) {
    this.uuid = norm(raw.uuid)
    this.chars = raw.characteristics.map(
      (c) =>
        new NativeCharacteristic(server, this.uuid, norm(c.uuid), {
          write: c.properties.write,
          writeWithoutResponse: c.properties.writeWithoutResponse,
          notify: c.properties.notify,
          read: c.properties.read,
        }),
    )
  }

  async getCharacteristic(uuid: string) {
    const found = this.chars.find((c) => c.uuid === norm(uuid))
    if (!found) throw new Error(`找不到特征 ${uuid}`)
    return found
  }

  async getCharacteristics() {
    return this.chars
  }
}

class NativeServer {
  connected = false
  private services: NativeService[] = []

  constructor(readonly device: NativeDevice) {}

  async connect() {
    await BleClient.connect(this.device.id, () => {
      this.connected = false
      this.device.dispatchEvent(new Event('gattserverdisconnected'))
    })
    this.connected = true
    this.services = (await BleClient.getServices(this.device.id)).map(
      (s) => new NativeService(this, s),
    )
    return this
  }

  disconnect() {
    this.connected = false
    BleClient.disconnect(this.device.id).catch(() => {})
  }

  async getPrimaryService(uuid: string) {
    const found = this.services.find((s) => s.uuid === norm(uuid))
    if (!found) throw new Error(`找不到服务 ${uuid}`)
    return found
  }

  async getPrimaryServices() {
    return this.services
  }
}

class NativeDevice extends EventTarget {
  readonly gatt: NativeServer

  constructor(
    readonly id: string,
    readonly name: string,
  ) {
    super()
    this.gatt = new NativeServer(this)
  }
}

interface Found {
  id: string
  name: string
  rssi: number
}

function namePrefixOf(options?: RequestDeviceOptions) {
  if (!options || !('filters' in options) || !options.filters) return ''
  return options.filters.find((f) => f.namePrefix)?.namePrefix ?? ''
}

async function scan(prefix: string): Promise<Found[]> {
  const found = new Map<string, Found>()
  await BleClient.requestLEScan({ allowDuplicates: false }, (r) => {
    const name = r.localName || r.device.name || ''
    if (!name) return
    if (prefix && !name.toUpperCase().startsWith(prefix.toUpperCase())) return
    found.set(r.device.deviceId, {
      id: r.device.deviceId,
      name,
      rssi: r.rssi ?? -127,
    })
  })
  try {
    await new Promise((r) => setTimeout(r, SCAN_MS))
  } finally {
    await BleClient.stopLEScan()
  }
  if (!appActive.value) throw new Error('应用已离开前台，请返回后重新扫描')
  return [...found.values()].sort((a, b) => b.rssi - a.rssi)
}

function pick(list: Found[]): Promise<Found> {
  return new Promise((resolve, reject) => {
    const mask = document.createElement('div')
    mask.className = 'ble-picker'
    const box = document.createElement('div')
    box.className = 'ble-picker-box'
    const title = document.createElement('h3')
    title.textContent = '选择车辆'
    box.appendChild(title)
    for (const item of list) {
      const btn = document.createElement('button')
      btn.textContent = `${item.name}  (${item.rssi} dBm)`
      btn.onclick = () => {
        mask.remove()
        resolve(item)
      }
      box.appendChild(btn)
    }
    const cancel = document.createElement('button')
    cancel.className = 'ble-picker-cancel'
    cancel.textContent = '取消'
    cancel.onclick = () => {
      mask.remove()
      reject(new DOMException('用户取消了选择', 'NotFoundError'))
    }
    box.appendChild(cancel)
    mask.appendChild(box)
    document.body.appendChild(mask)
  })
}

async function requestDevice(options?: RequestDeviceOptions) {
  if (!(await refreshNativeBluetooth())) throw new Error(state.message)
  const prefix = namePrefixOf(options)
  const list = await scan(prefix)
  if (!list.length) {
    throw new DOMException(
      prefix
        ? `附近没有找到 ${prefix} 开头的设备，请确认仪表已通电`
        : '附近没有找到蓝牙设备',
      'NotFoundError',
    )
  }
  const chosen = prefix && list.length === 1 ? list[0] : await pick(list)
  return new NativeDevice(chosen.id, chosen.name)
}

export async function installNativeBluetooth() {
  if (!isNativeApp || installed) return
  installed = true
  // Install the adapter before requesting permission, so a refusal remains recoverable.
  Object.defineProperty(navigator, 'bluetooth', {
    value: {
      requestDevice,
      getAvailability: async () => {
        try {
          return await refreshNativeBluetooth()
        } catch {
          return false
        }
      },
    },
    configurable: true,
  })
  await initializeAppLifecycle()
  onAppActivityChange((active) => {
    if (active) void refreshNativeBluetooth().catch(() => {})
  })
  await refreshNativeBluetooth().catch(() => {})
}

export async function disconnectNativeSessions() {
  if (!isNativeApp || !initialized) return
  const devices = await BleClient.getConnectedDevices([
    UUID_SERVICE_NORDIC,
    UUID_SERVICE_NINEBOT,
  ])
  for (const device of devices) await BleClient.disconnect(device.deviceId)
}
