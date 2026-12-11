<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import DashIcon from './DashIcon.vue'
import { requestScreenAwake } from './screenAwake'
import { exportTextFile } from './fileExport'
import { appActive, onAppActivityChange } from './appLifecycle'
import RideDashboard from './ride/RideDashboard.vue'
import {
  RIDE_MAX_SPEED,
  type RideAction,
  type RideConnection,
} from './ride/model'

interface RegisterReader {
  readRegisterSoft(
    module: number,
    index: number,
    length?: number,
    timeoutMs?: number,
  ): Promise<Uint8Array>
}

const props = defineProps<{
  client: RegisterReader
  active: boolean
  busy: boolean
  rideMode: boolean
  connection: RideConnection
}>()
const emit = defineEmits<{
  log: [text: string, level?: 'info' | 'ok' | 'warn' | 'error']
  rideAction: [action: RideAction]
}>()

interface Field {
  key: string
  board: number
  reg: number
  len: number
  fast?: boolean
}

const FIELDS: Field[] = [
  { key: 'speed', board: 0x01, reg: 0x26, len: 2, fast: true },
  { key: 'power', board: 0x01, reg: 0xbd, len: 2, fast: true },
  { key: 'gear', board: 0x01, reg: 0x09, len: 2 },
  { key: 'battery', board: 0x01, reg: 0xb5, len: 2 },
  { key: 'voltage', board: 0x01, reg: 0x33, len: 2 },
  { key: 'range', board: 0x01, reg: 0x25, len: 2 },
  { key: 'tripMax', board: 0x01, reg: 0x24, len: 2 },
  { key: 'tripAvg', board: 0x01, reg: 0x27, len: 2 },
  { key: 'rideSec', board: 0x01, reg: 0xba, len: 2 },
  { key: 'odometer', board: 0x01, reg: 0xb7, len: 4 },
  { key: 'temp', board: 0x01, reg: 0x23, len: 2 },
  { key: 'tpms', board: 0x04, reg: 0x8a, len: 10 },
]

// FZ110 档位 1/2/3；推车、倒车对应的数值未在车上核对，先显示原始码
const GEARS: Record<number, string> = {
  1: '1',
  2: '2',
  3: '3',
}
const ACCEL_TARGETS = [20, 30, 40, 50]
const STORE = 'fz110.player.v1'

const v = reactive({
  speed: null as number | null,
  power: null as number | null,
  gear: null as string | null,
  battery: null as number | null,
  voltage: null as number | null,
  range: null as number | null,
  tripMax: null as number | null,
  tripAvg: null as number | null,
  rideSec: null as number | null,
  odometer: null as number | null,
  temp: null as number | null,
  frontBar: null as number | null,
  rearBar: null as number | null,
  frontC: null as number | null,
  rearC: null as number | null,
})
const missing = reactive<Record<string, number>>({})
const fieldNames: Record<string, string> = {
  speed: '车速',
  power: '功率',
  gear: '挡位',
  battery: '电量',
  voltage: '电压',
  range: '续航',
  tripMax: '本次极速',
  tripAvg: '平均车速',
  rideSec: '骑行时长',
  odometer: '总里程',
  temp: '温度',
  tpms: '胎压与胎温',
}
const unsupported = computed(() =>
  FIELDS.filter((f) => (missing[f.key] ?? 0) >= 3).map(
    (f) => fieldNames[f.key] ?? f.key,
  ),
)

interface Saved {
  topSpeed: number
  topSpeedAt: string
  peakPower: number
  accelBest: Record<string, number>
  alertSpeed: number
}
function loadSaved(): Saved {
  try {
    const raw = localStorage.getItem(STORE)
    if (raw)
      return {
        topSpeed: 0,
        topSpeedAt: '',
        peakPower: 0,
        accelBest: {},
        alertSpeed: 0,
        ...JSON.parse(raw),
      }
  } catch {}
  return {
    topSpeed: 0,
    topSpeedAt: '',
    peakPower: 0,
    accelBest: {},
    alertSpeed: 0,
  }
}
const saved = reactive<Saved>(loadSaved())
watch(saved, () => localStorage.setItem(STORE, JSON.stringify(saved)), {
  deep: true,
})

const session = reactive({
  topSpeed: 0,
  peakPower: 0,
  peakRegen: 0,
  startOdo: null as number | null,
  energyWh: 0,
})
const sessionKm = computed(() =>
  v.odometer !== null && session.startOdo !== null
    ? (v.odometer - session.startOdo) / 1000
    : null,
)
const whPerKm = computed(() =>
  sessionKm.value && sessionKm.value > 0.2
    ? session.energyWh / sessionKm.value
    : null,
)

const accel = reactive({
  state: 'idle' as 'idle' | 'armed' | 'running' | 'done',
  startAt: 0,
  splits: {} as Record<string, number>,
})

interface Sample {
  t: number
  speed: number
  power: number | null
  voltage: number | null
}
const samples: Sample[] = []
const sampleCount = ref(0)
const speedUpdatedAt = ref(0)
const exportingCsv = ref(false)
const graph = ref<HTMLCanvasElement | null>(null)
const graphWindow = ref(60)
let graphObserver: ResizeObserver | null = null
const gaugePercent = computed(() =>
  Math.min(100, Math.max(0, ((v.speed ?? 0) / RIDE_MAX_SPEED) * 100)),
)
const gaugeTicks = Array.from({ length: 41 }, (_, i) => {
  const angle = ((135 + (i * 270) / 40) * Math.PI) / 180
  const major = i % 10 === 0
  return {
    x1: 230 + Math.cos(angle) * 170,
    y1: 182 + Math.sin(angle) * 170,
    x2: 230 + Math.cos(angle) * (major ? 180 : 175),
    y2: 182 + Math.sin(angle) * (major ? 180 : 175),
    major,
  }
})
const gaugeLabels = Array.from({ length: RIDE_MAX_SPEED / 20 + 1 }, (_, i) => {
  const angle = ((135 + (i * 20 * 270) / RIDE_MAX_SPEED) * Math.PI) / 180
  return {
    x: 230 + Math.cos(angle) * 197,
    y: 182 + Math.sin(angle) * 197,
    text: i * 20,
  }
})
const accelStatus = computed(
  () =>
    ({
      idle: '等待准备',
      armed: '已就绪，起步即开始',
      running: '正在计时…',
      done: '本轮已完成',
    })[accel.state],
)

const running = ref(false)
const demo = ref(false)
let demoTimer: ReturnType<typeof setInterval> | null = null
let demoClock = 0
let demoBattery = 0
let demoRideSec = 0
const DEMO_TICK_MS = 200
const DEMO_CYCLE_S = 42
const rideConnection = computed<RideConnection>(() =>
  demo.value
    ? {
        ...props.connection,
        connected: true,
        authenticated: true,
        busy: false,
        activity: null,
        serial: '演示模式 · 模拟数据',
        message: '',
      }
    : props.connection,
)
let loopGeneration = 0
let rideWakeLock: WakeLockSentinel | null = null
const rideAwake = ref(false)
let rideWakeGeneration = 0
let inFlight: Promise<unknown> = Promise.resolve()
let lastPowerAt = 0
let wakeLock: WakeLockSentinel | null = null
const wakeOn = ref(false)
let alerting = false
let audio: AudioContext | null = null

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const u16 = (b: Uint8Array, o = 0) => b[o] | (b[o + 1] << 8)
const i16 = (b: Uint8Array) => {
  const x = u16(b)
  return x & 0x8000 ? x - 0x10000 : x
}

function apply(key: string, b: Uint8Array) {
  switch (key) {
    case 'speed': {
      const s = u16(b) / 10
      if (s < 300) onSpeed(s)
      break
    }
    case 'power':
      onPower(i16(b))
      break
    case 'gear':
      v.gear = GEARS[b[0]] ?? `码 ${b[0]}`
      break
    case 'battery':
      v.battery = b[0]
      break
    case 'voltage':
      v.voltage = u16(b) / 100
      break
    case 'range':
      v.range = u16(b) / 10
      break
    case 'tripMax':
      v.tripMax = u16(b) / 10
      break
    case 'tripAvg':
      v.tripAvg = u16(b) / 10
      break
    case 'rideSec':
      v.rideSec = u16(b)
      break
    case 'odometer':
      v.odometer = u16(b) + u16(b, 2) * 65536
      if (session.startOdo === null) session.startOdo = v.odometer
      break
    case 'temp':
      v.temp = i16(b)
      break
    case 'tpms':
      v.rearBar = b[2] ? b[2] / 50 : null
      v.frontBar = b[3] ? b[3] / 50 : null
      v.rearC = b[4] ? b[4] - 40 : null
      v.frontC = b[5] ? b[5] - 40 : null
      break
  }
}

function onSpeed(s: number) {
  speedUpdatedAt.value = Date.now()
  const now = performance.now()
  v.speed = s
  samples.push({ t: now, speed: s, power: v.power, voltage: v.voltage })
  if (samples.length > 20000) samples.splice(0, 5000)
  sampleCount.value = samples.length
  if (s > session.topSpeed) session.topSpeed = s
  if (!demo.value && s > saved.topSpeed) {
    saved.topSpeed = s
    saved.topSpeedAt = new Date().toLocaleString()
  }
  stepAccel(s, now)
  checkAlert(s)
  draw()
}

function onPower(w: number) {
  const now = performance.now()
  if (lastPowerAt && v.power !== null && w > -20000 && w < 20000) {
    session.energyWh += (v.power * (now - lastPowerAt)) / 3_600_000
  }
  lastPowerAt = now
  v.power = w
  if (w > session.peakPower) session.peakPower = w
  if (w < session.peakRegen) session.peakRegen = w
  if (!demo.value && w > saved.peakPower) saved.peakPower = w
}

function stepAccel(s: number, now: number) {
  if (accel.state === 'armed' && s >= 1) {
    accel.state = 'running'
    accel.startAt = now
    accel.splits = {}
  }
  if (accel.state !== 'running') return
  const elapsed = (now - accel.startAt) / 1000
  for (const target of ACCEL_TARGETS) {
    if (s >= target && accel.splits[target] === undefined) {
      accel.splits[target] = elapsed
      const best = saved.accelBest[target]
      if (!demo.value && (best === undefined || elapsed < best)) {
        saved.accelBest[target] = elapsed
        emit(
          'log',
          `新纪录：0-${target} km/h 用时 ${elapsed.toFixed(2)} 秒`,
          'ok',
        )
      }
    }
  }
  if (
    s < 1 ||
    elapsed > 30 ||
    accel.splits[ACCEL_TARGETS[ACCEL_TARGETS.length - 1]] !== undefined
  ) {
    accel.state = 'done'
  }
}

function armAccel() {
  if ((v.speed ?? 0) >= 1) {
    emit('log', '先停稳（车速低于 1 km/h）再准备加速计时', 'warn')
    return
  }
  accel.state = 'armed'
  accel.splits = {}
}

function checkAlert(s: number) {
  const limit = saved.alertSpeed
  if (!limit) return
  if (s > limit && !alerting) {
    alerting = true
    beep()
    navigator.vibrate?.([200, 100, 200])
  } else if (s < limit - 2) {
    alerting = false
  }
}

function beep() {
  try {
    audio ??= new AudioContext()
    const osc = audio.createOscillator()
    const gain = audio.createGain()
    osc.frequency.value = 1200
    gain.gain.value = 0.2
    osc.connect(gain).connect(audio.destination)
    osc.start()
    osc.stop(audio.currentTime + 0.25)
  } catch {}
}

function draw() {
  const c = graph.value
  if (!c) return
  const rect = c.getBoundingClientRect()
  if (!rect.width || !rect.height) return
  const ratio = window.devicePixelRatio || 1
  c.width = Math.round(rect.width * ratio)
  c.height = Math.round(rect.height * ratio)
  const ctx = c.getContext('2d')
  if (!ctx) return
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  const w = rect.width
  const h = rect.height
  const left = 30,
    right = w - 8,
    bottom = h - 23,
    top = 10
  const now = performance.now()
  const win = graphWindow.value * 1000
  const recent = samples.filter((p) => now - p.t <= win)
  const maximum = Math.max(
    40,
    Math.ceil(Math.max(0, ...recent.map((p) => p.speed)) / 20) * 20,
  )
  ctx.clearRect(0, 0, w, h)
  ctx.font = '10px ui-monospace, monospace'
  ctx.strokeStyle = '#2b3028'
  ctx.fillStyle = '#848d7d'
  ctx.lineWidth = 1
  ctx.setLineDash([3, 5])
  for (let i = 0; i <= 4; i++) {
    const y = bottom - (i / 4) * (bottom - top)
    ctx.beginPath()
    ctx.moveTo(left, y)
    ctx.lineTo(right, y)
    ctx.stroke()
    ctx.fillText(String((maximum * i) / 4), 0, y + 3)
  }
  ctx.setLineDash([])
  for (let i = 0; i <= 4; i++) {
    ctx.textAlign = i === 0 ? 'left' : i === 4 ? 'right' : 'center'
    ctx.fillText(
      i === 4 ? '现在' : `−${graphWindow.value * (1 - i / 4)}s`,
      left + (i / 4) * (right - left),
      h - 3,
    )
  }
  if (!recent.length) return
  const points = recent.map((p) => ({
    x: right - ((now - p.t) / win) * (right - left),
    y: bottom - (p.speed / maximum) * (bottom - top),
  }))
  const gradient = ctx.createLinearGradient(0, top, 0, bottom)
  gradient.addColorStop(0, 'rgba(200, 242, 110, 0.24)')
  gradient.addColorStop(1, 'rgba(200, 242, 110, 0.01)')
  ctx.beginPath()
  ctx.moveTo(points[0].x, bottom)
  for (const point of points) ctx.lineTo(point.x, point.y)
  ctx.lineTo(points[points.length - 1].x, bottom)
  ctx.closePath()
  ctx.fillStyle = gradient
  ctx.fill()
  ctx.beginPath()
  points.forEach((point, i) =>
    i === 0 ? ctx.moveTo(point.x, point.y) : ctx.lineTo(point.x, point.y),
  )
  ctx.strokeStyle = '#c8f26e'
  ctx.lineWidth = 2
  ctx.lineJoin = 'round'
  ctx.stroke()
  const last = points[points.length - 1]
  ctx.beginPath()
  ctx.arc(last.x, last.y, 3, 0, Math.PI * 2)
  ctx.fillStyle = '#c8f26e'
  ctx.fill()
}

watch(graphWindow, draw)
onMounted(() => {
  graphObserver = new ResizeObserver(draw)
  if (graph.value) graphObserver.observe(graph.value)
  draw()
})

async function readField(f: Field) {
  if ((missing[f.key] ?? 0) >= 3) return
  try {
    const bytes = await props.client.readRegisterSoft(f.board, f.reg, f.len)
    if (!props.active) return
    missing[f.key] = 0
    apply(f.key, bytes)
  } catch (error) {
    const msg = (error as Error).message
    if (msg.includes('尚未完成')) return
    missing[f.key] = (missing[f.key] ?? 0) + 1
    if (missing[f.key] === 3)
      emit(
        'log',
        `寄存器 0x${f.reg.toString(16)}（${f.key}）连续无应答，这台仪表不提供，已跳过`,
        'warn',
      )
  }
}

async function loop(generation: number) {
  const current = () => running.value && generation === loopGeneration
  const fast = FIELDS.filter((f) => f.fast)
  const slow = FIELDS.filter((f) => !f.fast)
  let i = 0
  while (current()) {
    if (!props.active) {
      stop()
      break
    }
    if (props.busy) {
      await sleep(200)
      continue
    }
    for (const f of fast) {
      if (!current() || props.busy) break
      inFlight = readField(f)
      await inFlight
    }
    if (current() && !props.busy) {
      inFlight = readField(slow[i++ % slow.length])
      await inFlight
    }
    await sleep(40)
  }
}

async function start() {
  if (running.value || !props.active || props.busy || !appActive.value) return
  running.value = true
  const generation = ++loopGeneration
  await idle()
  if (!running.value || generation !== loopGeneration || !props.active) return
  for (const key of Object.keys(missing)) delete missing[key]
  lastPowerAt = 0
  emit('log', '仪表开始实时读取（只读，不写车）', 'ok')
  void loop(generation)
}

function stop() {
  loopGeneration++
  if (!running.value) return
  running.value = false
  lastPowerAt = 0
  emit('log', '仪表已暂停读取')
}

function demoSpeedAt(t: number) {
  const c = t % DEMO_CYCLE_S
  const top = 58
  if (c < 2) return 0
  if (c < 12) return top * (1 - Math.exp(-(c - 2) / 2.6))
  if (c < 24) return top - 3 + 4 * Math.sin((c - 12) * 0.9)
  if (c < 30) return 55 - ((c - 24) / 6) * 33
  if (c < 35) return 22 + 2 * Math.sin((c - 30) * 1.7)
  if (c < 39) return 22 * (1 - (c - 35) / 4)
  return 0
}

function demoTick() {
  const dt = DEMO_TICK_MS / 1000
  const prev = demoSpeedAt(demoClock)
  demoClock += dt
  const target = demoSpeedAt(demoClock)
  const s = Math.max(0, Math.round((target + (target > 1 ? (Math.random() - 0.5) * 0.8 : 0)) * 10) / 10)
  const accelKmhPerS = (target - prev) / dt
  const power = Math.round(
    s > 0.5 || accelKmhPerS > 0
      ? 40 + s * 9 + Math.max(0, accelKmhPerS) * 140 + Math.min(0, accelKmhPerS) * 90
      : 0,
  )
  demoBattery = Math.max(5, demoBattery - Math.max(0, power) * dt * 0.00002)
  v.gear = s > 35 ? '2' : demoClock % DEMO_CYCLE_S < 3 ? '3' : '2'
  v.battery = Math.round(demoBattery)
  v.voltage = Math.round((40 + demoBattery * 0.12 - Math.max(0, power) * 0.0009) * 100) / 100
  v.range = Math.round(demoBattery * 6.5) / 10
  if (s > 0) demoRideSec += dt
  v.rideSec = Math.floor(demoRideSec)
  v.odometer = (v.odometer ?? 1_200_000) + (s / 3.6) * dt
  if (session.startOdo === null) session.startOdo = v.odometer
  v.tripMax = Math.max(v.tripMax ?? 0, s)
  const km = (v.odometer - session.startOdo) / 1000
  v.tripAvg = demoRideSec ? Math.round((km / (demoRideSec / 3600)) * 10) / 10 : 0
  v.temp = 26
  v.frontBar = 2.4
  v.rearBar = 2.6
  v.frontC = 28
  v.rearC = 30
  onPower(power)
  onSpeed(s)
}

async function startDemo() {
  if (demo.value) return
  if (props.active) {
    emit('log', '已连接车辆，先断开再进入演示模式', 'warn')
    return
  }
  stop()
  await idle()
  for (const key of Object.keys(v) as (keyof typeof v)[]) v[key] = null
  resetSession()
  demoClock = 0
  demoBattery = 86
  demoRideSec = 0
  demo.value = true
  demoTick()
  demoTimer = setInterval(demoTick, DEMO_TICK_MS)
  emit('log', '演示模式已开启：显示的是模拟数据，不连车，不写入个人纪录', 'ok')
}

function stopDemo() {
  if (!demo.value) return
  if (demoTimer) clearInterval(demoTimer)
  demoTimer = null
  demo.value = false
  speedUpdatedAt.value = 0
  for (const key of Object.keys(v) as (keyof typeof v)[]) v[key] = null
  resetSession()
  emit('log', '演示模式已关闭')
}

function toggleDemo() {
  if (demo.value) stopDemo()
  else void startDemo()
}

async function restartReading() {
  stop()
  await idle()
  await start()
}

async function syncRideMode() {
  const generation = ++rideWakeGeneration
  const shouldRun =
    props.rideMode && props.active && !props.busy && appActive.value
  if (!shouldRun) {
    if (props.rideMode || !props.active) stop()
    if (rideWakeLock) {
      const lease = rideWakeLock
      await lease.release().catch(() => {
        emit('log', '暂时无法恢复屏幕休眠，返回仪表后可重试', 'warn')
      })
      if (lease.released && rideWakeLock === lease) {
        rideWakeLock = null
        rideAwake.value = false
      }
    }
    return
  }
  void start()
  if (rideWakeLock && !rideWakeLock.released) return
  try {
    const lease = await requestScreenAwake()
    if (
      generation !== rideWakeGeneration ||
      !props.rideMode ||
      !props.active ||
      !appActive.value
    ) {
      await lease.release()
      return
    }
    rideWakeLock = lease
    rideAwake.value = true
    lease.addEventListener('release', () => {
      if (rideWakeLock === lease) {
        rideWakeLock = null
        rideAwake.value = false
      }
    })
  } catch {
    emit('log', '无法自动开启常亮，请保持仪表在前台显示', 'warn')
  }
}
watch(
  () => [props.rideMode, props.active, props.busy] as const,
  () => {
    void syncRideMode()
  },
  { immediate: true },
)

async function idle() {
  await inFlight.catch(() => {})
}

async function toggleWake() {
  try {
    if (wakeLock) {
      await wakeLock.release()
      return
    }
    const sentinel = await requestScreenAwake()
    wakeLock = sentinel
    wakeOn.value = true
    sentinel.addEventListener('release', () => {
      if (wakeLock === sentinel) {
        wakeLock = null
        wakeOn.value = false
      }
    })
  } catch {
    emit('log', '无法开启屏幕常亮，请保持页面在前台后重试', 'warn')
  }
}

function updateAlertSpeed(event: Event) {
  const input = event.target as HTMLInputElement
  const value = Number(input.value)
  saved.alertSpeed = Number.isFinite(value)
    ? Math.min(99, Math.max(0, Math.round(value)))
    : 0
  input.value = String(saved.alertSpeed)
}

function resetSession() {
  session.topSpeed = 0
  session.peakPower = 0
  session.peakRegen = 0
  session.startOdo = v.odometer
  session.energyWh = 0
  lastPowerAt = 0
  samples.length = 0
  sampleCount.value = 0
  draw()
}

function resetRecords() {
  if (!confirm('清空历史极速、峰值功率和加速纪录？')) return
  saved.topSpeed = 0
  saved.topSpeedAt = ''
  saved.peakPower = 0
  saved.accelBest = {}
}

async function exportCsv() {
  if (!samples.length || exportingCsv.value || props.busy) return
  exportingCsv.value = true
  try {
    const t0 = samples[0].t
    const rows = ['秒,车速km/h,功率W,电压V']
    for (const p of samples)
      rows.push(
        `${((p.t - t0) / 1000).toFixed(2)},${p.speed},${p.power ?? ''},${p.voltage ?? ''}`,
      )
    const filename = `fz110-ride-${new Date().toISOString().slice(0, 19).replace(/:/g, '')}.csv`
    await exportTextFile(
      filename,
      '\ufeff' + rows.join('\n'),
      'text/csv;charset=utf-8',
    )
  } catch (error) {
    emit('log', `骑行数据导出失败：${(error as Error).message}`, 'error')
  } finally {
    exportingCsv.value = false
  }
}

const fmt = (x: number | null, d = 1, unit = '') =>
  x === null ? '—' : `${x.toFixed(d)}${unit}`
const rideText = computed(() => {
  if (v.rideSec === null) return '—'
  const m = Math.floor(v.rideSec / 60)
  return `${m} 分 ${v.rideSec % 60} 秒`
})
const overLimit = computed(
  () => !!saved.alertSpeed && (v.speed ?? 0) > saved.alertSpeed,
)

watch(
  () => props.active,
  (on) => {
    if (on) stopDemo()
    if (!on && !demo.value) {
      stop()
      speedUpdatedAt.value = 0
      for (const key of Object.keys(v) as (keyof typeof v)[]) v[key] = null
    }
  },
)
const removeActivityListener = onAppActivityChange((active) => {
  if (!active) stop()
  if (props.rideMode) void syncRideMode()
})
onMounted(() => {
  if (new URLSearchParams(location.search).has('demo')) void startDemo()
})
onBeforeUnmount(() => {
  if (demoTimer) clearInterval(demoTimer)
  removeActivityListener()
  running.value = false
  loopGeneration++
  rideWakeGeneration++
  rideWakeLock?.release().catch(() => {})
  wakeLock?.release().catch(() => {})
  audio?.close().catch(() => {})
  graphObserver?.disconnect()
})

async function prepareNavigation() {
  rideWakeGeneration++
  stop()
  await idle()
  const automatic = rideWakeLock
  const manual = wakeLock
  if (automatic && !automatic.released) await automatic.release()
  if (rideWakeLock === automatic) {
    rideWakeLock = null
    rideAwake.value = false
  }
  if (manual && !manual.released) await manual.release()
  if (wakeLock === manual) {
    wakeLock = null
    wakeOn.value = false
  }
}

defineExpose({ idle, stop, prepareNavigation })
</script>

<template>
  <Teleport to="body">
    <RideDashboard
      v-if="rideMode"
      :readings="v"
      :connection="rideConnection"
      :running="running || demo"
      :demo="demo"
      :updated-at="speedUpdatedAt"
      :awake="rideAwake || wakeOn"
      :trip-km="sessionKm"
      :top-speed="session.topSpeed"
      :ride-time="rideText"
      :alert-speed="saved.alertSpeed"
      @action="(action) => emit('rideAction', action)"
      @start="restartReading"
      @alert="(speed) => (saved.alertSpeed = speed)"
      @demo="toggleDemo"
    />
  </Teleport>
  <div v-show="!rideMode" class="player-dashboard">
    <div class="dashboard-toolbar">
      <div class="section-kicker">
        <span
          class="status-dot"
          :class="running ? 'online pulsing' : 'offline'"
        />{{
          running
            ? '正在读取车辆数据'
            : sampleCount
              ? '读取已暂停'
              : '实时车辆数据'
        }}<span class="read-only-tag">只读模式</span>
      </div>
      <div class="button-row">
        <button
          class="button subtle small wake-button"
          :class="{ enabled: wakeOn }"
          :aria-pressed="wakeOn"
          :aria-label="wakeOn ? '关闭屏幕常亮' : '开启屏幕常亮'"
          @click="toggleWake"
        >
          <DashIcon name="sun" :size="16" /><span>{{
            wakeOn ? '屏幕常亮已开启' : '屏幕常亮'
          }}</span></button
        ><button v-if="running" class="button small" @click="stop">
          <DashIcon name="pause" :size="15" />暂停读取</button
        ><button
          v-else
          class="button primary small"
          :disabled="!active || busy"
          @click="start"
        >
          <DashIcon name="play" :size="15" />{{
            sampleCount ? '继续读取' : '开始读取'
          }}
        </button>
      </div>
    </div>

    <div class="instrument-grid">
      <section
        class="panel speed-panel"
        :class="{ 'over-limit': overLimit }"
        aria-labelledby="speed-heading"
      >
        <div class="section-heading">
          <h2 id="speed-heading">
            实时车速 <span class="label-en">SPEED</span>
          </h2>
          <span class="live-label" :class="{ live: running }"
            ><span
              class="status-dot"
              :class="running ? 'online' : 'offline'"
            />{{ running ? 'LIVE' : sampleCount ? 'PAUSED' : 'STANDBY' }}</span
          >
        </div>
        <div class="speedometer">
          <svg class="gauge-art" viewBox="0 0 460 350" aria-hidden="true">
            <defs>
              <linearGradient id="gauge-gradient" x1="0" y1="1" x2="1" y2="0">
                <stop offset="0%" stop-color="#8aaa47" />
                <stop offset="100%" stop-color="#d9ff94" />
              </linearGradient>
            </defs>
            <path
              class="gauge-track"
              d="M123.934 288.066 A150 150 0 1 1 336.066 288.066"
              pathLength="100"
            />
            <path
              class="gauge-fill"
              d="M123.934 288.066 A150 150 0 1 1 336.066 288.066"
              pathLength="100"
              :stroke-dasharray="`${gaugePercent} 100`"
            />
            <line
              v-for="(tick, i) in gaugeTicks"
              :key="i"
              :x1="tick.x1"
              :y1="tick.y1"
              :x2="tick.x2"
              :y2="tick.y2"
              class="gauge-tick"
              :class="{ major: tick.major }"
            />
            <text
              v-for="label in gaugeLabels"
              :key="label.text"
              :x="label.x"
              :y="label.y"
              class="gauge-label"
              text-anchor="middle"
              dominant-baseline="middle"
            >
              {{ label.text }}
            </text>
          </svg>
          <div class="speed-reading">
            <span class="speed-caption">{{
              overLimit
                ? '已超过提醒车速'
                : running
                  ? '当前车速'
                  : sampleCount
                    ? '上次读取车速'
                    : '等待车辆连接'
            }}</span><strong class="speed-value">{{
              v.speed === null ? '—' : v.speed.toFixed(1)
            }}</strong
            ><span class="speed-unit">km/h</span
            ><span class="gear-indicator"
              ><span>挡位</span><b>{{ v.gear ?? '—' }}</b></span
            >
          </div>
        </div>
        <div class="speed-summary">
          <div>
            <span>本次极速</span
            ><strong
              >{{ session.topSpeed.toFixed(1) }}<small>km/h</small></strong
            >
          </div>
          <span class="summary-divider" />
          <div>
            <span>平均车速</span
            ><strong>{{ fmt(v.tripAvg, 1) }}<small>km/h</small></strong>
          </div>
          <span class="summary-divider" />
          <div>
            <span>骑行时长</span
            ><strong class="ride-duration">{{ rideText }}</strong>
          </div>
        </div>
      </section>

      <section class="panel vehicle-panel" aria-labelledby="vehicle-heading">
        <div class="section-heading">
          <h2 id="vehicle-heading">
            车辆状态 <span class="label-en">OVERVIEW</span>
          </h2>
          <DashIcon name="chip" :size="17" />
        </div>
        <div class="vehicle-primary-grid">
          <div class="vehicle-metric">
            <span class="metric-label"
              ><DashIcon name="battery" :size="18" />剩余电量</span
            ><strong>{{ v.battery ?? '—' }}<small>%</small></strong>
            <div class="metric-track">
              <span
                :style="{
                  width: Math.max(0, Math.min(100, v.battery ?? 0)) + '%',
                }"
                :class="{ low: v.battery !== null && v.battery < 20 }"
              />
            </div>
          </div>
          <div class="vehicle-metric">
            <span class="metric-label"
              ><DashIcon name="route" :size="18" />预计续航</span
            ><strong>{{ fmt(v.range, 1) }}<small>km</small></strong
            ><span class="metric-footnote">来自车辆估算</span>
          </div>
          <div class="vehicle-metric">
            <span class="metric-label"
              ><DashIcon name="power" :size="18" />实时功率</span
            ><strong>{{ fmt(v.power, 0) }}<small>W</small></strong
            ><span class="metric-footnote">{{
              v.power === null
                ? '等待数据'
                : v.power < 0
                  ? '正在回收能量'
                  : '当前输出功率'
            }}</span>
          </div>
          <div class="vehicle-metric">
            <span class="metric-label"
              ><DashIcon name="gauge" :size="18" />电池电压</span
            ><strong>{{ fmt(v.voltage, 2) }}<small>V</small></strong
            ><span class="metric-footnote">实时电压</span>
          </div>
        </div>
        <div class="vehicle-secondary">
          <div>
            <span>累计里程</span
            ><b
              >{{ v.odometer === null ? '—' : (v.odometer / 1000).toFixed(1) }}
              <small>km</small></b
            >
          </div>
          <div>
            <span>前 / 后胎压</span
            ><b
              >{{ fmt(v.frontBar, 2) }} <i>/</i> {{ fmt(v.rearBar, 2) }}
              <small>bar</small></b
            >
          </div>
          <div>
            <span>前 / 后胎温</span
            ><b
              >{{ fmt(v.frontC, 0) }} <i>/</i> {{ fmt(v.rearC, 0) }}
              <small>°C</small></b
            >
          </div>
          <div>
            <span
              >仪表温度
              <span
                title="寄存器 0x23 的温度读数，具体传感器含义待确认"
                class="temperature-info"
                ><DashIcon name="info" :size="12" /></span></span
            ><b>{{ fmt(v.temp, 0) }} <small>°C · 待确认</small></b>
          </div>
          <div>
            <span>车辆记录极速</span
            ><b>{{ fmt(v.tripMax, 1) }} <small>km/h</small></b>
          </div>
        </div>
      </section>
    </div>

    <section class="panel chart-panel" aria-labelledby="chart-heading">
      <div class="section-heading">
        <h2 id="chart-heading">
          <DashIcon name="chart" :size="18" />速度趋势
          <span class="chart-legend"><i />km/h</span>
        </h2>
        <div class="segmented" aria-label="趋势时间范围">
          <button
            :class="{ active: graphWindow === 60 }"
            :aria-pressed="graphWindow === 60"
            @click="graphWindow = 60"
          >
            60 秒</button
          ><button
            :class="{ active: graphWindow === 180 }"
            :aria-pressed="graphWindow === 180"
            @click="graphWindow = 180"
          >
            3 分钟
          </button>
        </div>
      </div>
      <div class="chart-container">
        <canvas
          ref="graph"
          class="speed-graph"
          role="img"
          :aria-label="
            sampleCount
              ? `最近 ${graphWindow} 秒速度趋势，共 ${sampleCount} 个采样点`
              : '速度趋势图，等待读取数据'
          "
        />
        <div v-if="!sampleCount" class="chart-empty">
          <span>等待第一段骑行数据</span
          ><small>{{
            active
              ? '点击「开始读取」查看实时速度趋势'
              : '连接车辆并开始读取后，曲线会出现在这里'
          }}</small>
        </div>
      </div>
    </section>

    <section class="panel session-panel" aria-labelledby="session-heading">
      <div class="section-heading">
        <h2 id="session-heading">
          <DashIcon name="route" :size="18" />本次骑行
        </h2>
        <div class="button-row">
          <button class="button subtle small" @click="resetSession">
            <DashIcon name="reset" :size="15" /><span>重新统计</span></button
          ><button
            class="button small"
            :disabled="!sampleCount || busy || exportingCsv"
            @click="exportCsv"
          >
            <DashIcon name="download" :size="15" />导出 CSV
          </button>
        </div>
      </div>
      <div class="session-grid">
        <div>
          <span>本次里程</span
          ><strong>{{ fmt(sessionKm, 2) }}<small>km</small></strong>
        </div>
        <div>
          <span>本次极速</span
          ><strong>{{ session.topSpeed.toFixed(1) }}<small>km/h</small></strong>
        </div>
        <div>
          <span>峰值功率</span
          ><strong>{{ session.peakPower }}<small>W</small></strong>
        </div>
        <div>
          <span>最大回收</span
          ><strong>{{ session.peakRegen }}<small>W</small></strong>
        </div>
        <div>
          <span>累计耗电</span
          ><strong>{{ session.energyWh.toFixed(1) }}<small>Wh</small></strong>
        </div>
        <div>
          <span>平均能耗</span
          ><strong>{{ fmt(whPerKm, 1) }}<small>Wh/km</small></strong>
        </div>
      </div>
    </section>

    <div class="details-grid">
      <section class="panel acceleration-panel" aria-labelledby="accel-heading">
        <div class="section-heading">
          <h2 id="accel-heading">
            <DashIcon name="flag" :size="18" />加速计时
          </h2>
          <span
            class="tag"
            :class="{
              positive: accel.state === 'armed' || accel.state === 'running',
            }"
            >{{ accelStatus }}</span
          >
        </div>
        <p class="section-description">
          停稳后准备，起步自动计时，记录你的每一次突破。
        </p>
        <div class="acceleration-grid">
          <div v-for="t in ACCEL_TARGETS" :key="t">
            <span>0 <i>—</i> {{ t }}<small>km/h</small></span
            ><strong
              >{{
                accel.splits[t] === undefined
                  ? '—'
                  : accel.splits[t].toFixed(2)
              }}<small>s</small></strong
            ><span class="best-time"
              >最佳
              {{
                saved.accelBest[t] === undefined
                  ? '—'
                  : saved.accelBest[t].toFixed(2) + ' s'
              }}</span
            >
          </div>
        </div>
        <div class="accel-bottom">
          <p class="footnote">仅限封闭场地 · 采样误差约 0.3 秒</p>
          <button
            class="button small"
            :disabled="!running || accel.state === 'running'"
            @click="armAccel"
          >
            <DashIcon name="flag" :size="15" />{{
              accel.state === 'armed' ? '重新准备' : '准备计时'
            }}
          </button>
        </div>
      </section>
      <section class="panel records-panel" aria-labelledby="records-heading">
        <div class="section-heading">
          <h2 id="records-heading">
            <DashIcon name="trophy" :size="18" />个人纪录
          </h2>
          <button class="text-button muted" @click="resetRecords">
            清空纪录
          </button>
        </div>
        <div class="record-grid">
          <div>
            <span>历史极速</span
            ><strong>{{ saved.topSpeed.toFixed(1) }}<small>km/h</small></strong
            ><small class="record-date">{{
              saved.topSpeedAt || '等你创造新纪录'
            }}</small>
          </div>
          <div>
            <span>历史峰值功率</span
            ><strong>{{ saved.peakPower }}<small>W</small></strong
            ><small class="record-date">保存在当前浏览器</small>
          </div>
        </div>
        <div class="alert-setting">
          <span class="alert-label"
            ><DashIcon name="bell" :size="18" /><span
              ><label for="speed-alert">超速提醒</label
              ><small>{{
                saved.alertSpeed
                  ? '超速时变色、提示音与震动'
                  : '设置为 0 时关闭提醒'
              }}</small></span
            ></span
          >
          <div class="alert-input">
            <input
              id="speed-alert"
              :value="saved.alertSpeed"
              type="number"
              min="0"
              max="99"
              step="1"
              inputmode="numeric"
              @input="updateAlertSpeed"
              @blur="updateAlertSpeed"
            /><span>km/h</span>
          </div>
        </div>
      </section>
    </div>
    <p v-if="unsupported.length" class="unsupported-note">
      <DashIcon name="info" :size="15" />当前仪表暂不提供：{{
        unsupported.join('、')
      }}。其余数据正常读取。
    </p>
    <details class="settings-note">
      <summary>
        <DashIcon name="info" :size="16" />关于其它车辆设置<DashIcon
          name="down"
          :size="15"
        />
      </summary>
      <div>
        <p>
          感应解锁、锁车和动能回收暂不支持，请在九号官方 App
          中设置。这些功能通过整车控制器的私有命令实现，当前工具仅读取仪表数据。
        </p>
        <p>
          网页蓝牙无法持续获取已连接设备的信号强度，因此不支持「靠近自动解锁」。FZ110
          无把手灯，对应设置不开放。
        </p>
      </div>
    </details>
  </div>
</template>
