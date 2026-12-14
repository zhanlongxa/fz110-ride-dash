<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import DashIcon from '../DashIcon.vue'
import { prepareDialog } from '../dialogs'
import { appActive, onAppActivityChange } from '../appLifecycle'
import EnergyRibbon from './EnergyRibbon.vue'
import HudSprint from './HudSprint.vue'
import PulseCluster from './PulseCluster.vue'
import MotoCluster from './MotoCluster.vue'
import RideArchive from './RideArchive.vue'
import { createCockpitState, unlockCockpit, updateCockpit } from './cockpit'
import { loadNitroEffectMode, screenNitro, type NitroEffectMode } from './visuals'
import { createNitroState, stepNitro, resetNitroMotion, loadNitroMode, nitroVisual, type NitroMode, type NitroReading, type NitroStyle } from './nitro'
import type { useRideHistory } from './useRideHistory'
import {
  hasFreshSpeed,
  RIDE_HOT_SPEED,
  RIDE_MAX_SPEED,
  RIDE_WARM_SPEED,
  speedSegments,
  type RideAction,
  type RideConnection,
  type RideReadings,
} from './model'

const props = defineProps<{
  readings: RideReadings
  connection: RideConnection
  running: boolean
  updatedAt: number
  powerUpdatedAt: number
  nosUpdatedAt: number
  telemetrySession: number
  archive: ReturnType<typeof useRideHistory>
  awake: boolean
  tripKm: number | null
  topSpeed: number
  rideTime: string
  alertSpeed: number
  demo: boolean
  slipAt: number
  slipCut: boolean
}>()
const emit = defineEmits<{
  action: [action: RideAction]
  start: []
  alert: [speed: number]
  demo: []
}>()
const now = ref(Date.now())
let clock: ReturnType<typeof setInterval> | null = null
const options = ref<HTMLDialogElement | null>(null)
const archiveDialog = ref<InstanceType<typeof RideArchive> | null>(null)
const cockpit = reactive(createCockpitState())
function loadAutoCockpit() {
  try { return localStorage.getItem('fz110.ride.autoCockpit') !== 'off' } catch { return true }
}
const autoCockpit = ref(loadAutoCockpit())
const unlockProgress = ref(0)
let unlockTimer: ReturnType<typeof setInterval> | null = null
let unlockStartedAt = 0
let unlockPointer: number | null = null
const recordingLabel = computed(() => props.demo ? '演示数据 · 不存档' : props.archive.recording.value ? '正在记录行程' : '起步后自动记录')
type RideTheme = 'track' | 'color' | 'dial' | 'hud' | 'moto'
const THEMES: RideTheme[] = ['track', 'color', 'dial', 'hud', 'moto']
function initialTheme(): RideTheme {
  try {
    const fromUrl = new URLSearchParams(location.search).get('theme') as RideTheme | null
    if (fromUrl && THEMES.includes(fromUrl)) return fromUrl
    const stored = localStorage.getItem('fz110.ride.theme') as RideTheme | null
    if (stored && THEMES.includes(stored)) return stored
  } catch {}
  return 'track'
}
const theme = ref<RideTheme>(initialTheme())
const motionTheme = computed(() => theme.value === 'hud' || theme.value === 'moto')

const SEGMENTS = 40
const segmentAt = (kmh: number) => (kmh / RIDE_MAX_SPEED) * SEGMENTS
const stripMarks = Array.from(
  { length: RIDE_MAX_SPEED / 10 + 1 },
  (_, i) => i * 10,
)

const DIAL_C = 200
const DIAL_R = 168
const DIAL_START = 150
const DIAL_SWEEP = 240
const dialAngle = (kmh: number) =>
  DIAL_START + (Math.min(RIDE_MAX_SPEED, Math.max(0, kmh)) / RIDE_MAX_SPEED) * DIAL_SWEEP
const dialPoint = (angle: number, radius: number) => {
  const a = (angle * Math.PI) / 180
  return { x: DIAL_C + radius * Math.cos(a), y: DIAL_C + radius * Math.sin(a) }
}
function dialArc(from: number, to: number, radius: number) {
  const a = dialPoint(dialAngle(from), radius)
  const b = dialPoint(dialAngle(to), radius)
  const large = dialAngle(to) - dialAngle(from) > 180 ? 1 : 0
  return `M${a.x.toFixed(1)} ${a.y.toFixed(1)} A${radius} ${radius} 0 ${large} 1 ${b.x.toFixed(1)} ${b.y.toFixed(1)}`
}
const dialTrack = dialArc(0, RIDE_MAX_SPEED, DIAL_R)
const dialRedZone = dialArc(RIDE_HOT_SPEED, RIDE_MAX_SPEED, DIAL_R)
const dialTicks = Array.from({ length: RIDE_MAX_SPEED / 2 + 1 }, (_, i) => {
  const kmh = i * 2
  const major = kmh % 10 === 0
  const angle = dialAngle(kmh)
  const outer = dialPoint(angle, DIAL_R - 14)
  const inner = dialPoint(angle, DIAL_R - (major ? 34 : 24))
  return { kmh, major, hot: kmh >= RIDE_HOT_SPEED, outer, inner }
})
const dialLabels = Array.from({ length: RIDE_MAX_SPEED / 10 + 1 }, (_, i) => {
  const kmh = i * 10
  return { kmh, ...dialPoint(dialAngle(kmh), DIAL_R - 56) }
})
const live = computed(() =>
  hasFreshSpeed(
    props.connection.connected && props.connection.authenticated,
    props.running,
    props.updatedAt,
    now.value,
  ),
)
const speed = computed(() => (live.value ? props.readings.speed : null))
const accelLevel = ref(0)
const slowingLevel = ref(0)
watch([speed, () => props.updatedAt, () => props.telemetrySession, appActive], ([s, at, session, active], [prev, prevAt, prevSession, wasActive]) => {
  const dt = (at - prevAt) / 1000
  if (!active || !wasActive || s === null || prev === null || s < 0.5 || session !== prevSession || dt > 1) {
    accelLevel.value = 0
    slowingLevel.value = 0
  } else if (dt > 0) {
    // Drive the effect by km/h per second so a faster read loop doesn't weaken it.
    const rise = (s - prev) / Math.max(0.08, dt)
    const target = Math.min(1, Math.max(0, (rise - 2.5) / 10))
    const response = target > accelLevel.value ? 0.10 : 0.38
    accelLevel.value += (target - accelLevel.value) * (1 - Math.exp(-dt / response))
    const slowing = Math.min(1, Math.max(0, (-rise - 3) / 16))
    slowingLevel.value += (slowing - slowingLevel.value) * (1 - Math.exp(-dt / 0.18))
  }
})
const powerLive = computed(() => live.value && hasFreshSpeed(true, props.running, props.powerUpdatedAt, now.value))
const NITRO_MODES: NitroMode[] = ['auto', 'sim', 'off']
const NITRO_MODE_NAMES: Record<NitroMode, string> = { auto: '原厂', sim: '模拟', off: '关闭' }
function savedNitroMode(): NitroMode {
  try { return loadNitroMode(localStorage.getItem('fz110.ride.nitro')) } catch { return 'auto' }
}
const nitroMode = ref<NitroMode>(savedNitroMode())
function savedNitroStyle(): NitroStyle {
  try { return localStorage.getItem('fz110.ride.nitroStyle') === 'show' ? 'show' : 'ride' } catch { return 'ride' }
}
const nitroStyle = ref<NitroStyle>(savedNitroStyle())
function savedEffectMode(): NitroEffectMode {
  try { return loadNitroEffectMode(localStorage.getItem('fz110.ride.nitroEffect')) } catch { return 'auto' }
}
const effectMode = ref<NitroEffectMode>(savedEffectMode())
const EFFECT_MODES: NitroEffectMode[] = ['auto', 'always', 'off']
const EFFECT_NAMES: Record<NitroEffectMode, string> = { auto: '跟随氮气', always: '常开', off: '关闭' }
function setEffectMode(next: NitroEffectMode) {
  if (cockpit.locked) return
  effectMode.value = next
  try { localStorage.setItem('fz110.ride.nitroEffect', next) } catch {}
}
const nitroState = createNitroState()
const idleNitro = (): NitroReading => ({ enabled: nitroMode.value !== 'off', source: 'none', level: null, ready: false, active: false, intensity: 0, phase: 'idle' })
const nitro = ref<NitroReading>(idleNitro())
let nitroTimer: ReturnType<typeof setInterval> | null = null
let nitroAt = 0
function clearNitro() {
  resetNitroMotion(nitroState)
  nitro.value = idleNitro()
  nitroAt = 0
}
function tickNitro() {
  if (!appActive.value) return clearNitro()
  const at = performance.now()
  const dt = nitroAt ? (at - nitroAt) / 1000 : 0.1
  nitroAt = at
  nitro.value = stepNitro(nitroState, {
    now: Date.now(),
    session: `${props.telemetrySession}:${props.demo ? 'demo' : props.connection.serial}`,
    speed: speed.value,
    speedUpdatedAt: props.updatedAt,
    power: powerLive.value ? props.readings.power : null,
    factoryPercent: live.value ? props.readings.nosPercent : null,
    factoryBoost: live.value ? props.readings.nosBoost : null,
    factoryUpdatedAt: props.nosUpdatedAt,
    factoryVerified: nitroMode.value === 'auto',
  }, nitroMode.value, dt)
}
function setNitroMode(next: NitroMode) {
  if (cockpit.locked) return
  nitroMode.value = next
  try { localStorage.setItem('fz110.ride.nitro', next) } catch {}
  tickNitro()
}
function setNitroStyle(next: NitroStyle) {
  if (cockpit.locked) return
  nitroStyle.value = next
  try { localStorage.setItem('fz110.ride.nitroStyle', next) } catch {}
}
const nitroAppearance = computed(() => nitroVisual(nitro.value.intensity, nitroStyle.value))
const nitroActive = computed(() => live.value && nitro.value.enabled && nitro.value.intensity > 0)
const hudMoving = computed(() => (speed.value ?? 0) > 0.5 && appActive.value)
const hudVisual = computed(() => screenNitro(speed.value, appActive.value, effectMode.value, accelLevel.value, nitro.value.intensity, nitro.value.active))
const hudSprint = computed(() => hudVisual.value.intensity)
const hudBoost = computed(() => hudVisual.value.boost)
const hudOverload = computed(() => hudVisual.value.overload)
const stoppedSince = ref<number | null>(null)
watch([speed, () => props.telemetrySession, appActive], ([s, session, active], [, previousSession]) => {
  if (session !== previousSession || !active || s === null || s > 0.5) stoppedSince.value = null
  if (active && s !== null && s <= 0.5) stoppedSince.value ??= Date.now()
}, { immediate: true })
const hudParked = computed(() => speed.value !== null && stoppedSince.value !== null && now.value - stoppedSince.value >= 1000)
const nitroLabel = computed(() => nitroMode.value === 'auto' ? '原厂氮气' : '模拟充能')
const nitroCaption = computed(() => {
  if (!live.value) return '待机'
  if (nitro.value.source === 'none' || nitro.value.level === null)
    return nitroMode.value === 'auto' ? '等待原厂数据' : '等待模拟数据'
  if (nitro.value.phase === 'release') return '渐退'
  if (nitro.value.active) return 'BOOST'
  if (nitro.value.ready) return '就绪'
  return '充能中'
})
watch(() => [props.telemetrySession, props.connection.connected, props.connection.authenticated, props.running, props.demo] as const, clearNitro, { flush: 'sync' })
const slipRecent = computed(() => live.value && props.slipAt > 0 && now.value - props.slipAt < 3000)
const segments = computed(() => speedSegments(speed.value))
const needleAngle = computed(() => dialAngle(speed.value ?? 0))
const speedFill = computed(
  () => (Math.min(RIDE_MAX_SPEED, Math.max(0, speed.value ?? 0)) / RIDE_MAX_SPEED) * 100,
)
const overLimit = computed(
  () =>
    !!props.alertSpeed &&
    speed.value !== null &&
    speed.value > props.alertSpeed,
)
const status = computed(() => {
  if (props.demo) return '演示模式'
  if (props.connection.switchingMode) return '正在切换展示版本'
  if (props.connection.activity === 'connect') return '正在连接车辆'
  if (props.connection.activity === 'pair') return '等待车上确认'
  if (!props.connection.connected) return '等待连接'
  if (!props.connection.authenticated) return '等待按键配对'
  if (live.value) return '实时连接'
  return props.running ? '等待车辆数据' : '读取已暂停'
})
const actionLabel = computed(() => {
  if (props.connection.switchingMode) return '正在打开…'
  if (props.connection.activity === 'connect') return '正在连接…'
  if (props.connection.activity === 'pair') return '请在车上确认'
  if (!props.connection.available) return '查看连接方式'
  if (['denied', 'off'].includes(props.connection.nativeStatus))
    return '打开蓝牙设置'
  if (!props.connection.connected) return '连接我的 FZ110'
  if (!props.connection.authenticated) return '车上按键配对'
  return '重新读取'
})
const hint = computed(() => {
  if (props.demo) return '模拟数据，不连车，不写入个人纪录'
  if (
    props.connection.nativeMessage &&
    props.connection.nativeStatus !== 'ready'
  )
    return props.connection.nativeMessage
  if (props.connection.message) return props.connection.message
  if (props.connection.activity === 'pair') return '请在 60 秒内按下车辆确认键'
  if (!props.connection.connected)
    return '连接车辆后，自动开启实时仪表与屏幕常亮'
  if (!props.connection.authenticated)
    return '再点一次下方按钮，然后在车上按确认键'
  if (!live.value) return '当前读数已隐藏，等待读取最新数据'
  return props.awake ? '屏幕常亮已开启' : '保持应用在前台运行'
})
const time = computed(() =>
  new Date(now.value).toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }),
)
const value = (n: number | null, digits = 0) =>
  n === null ? '—' : n.toFixed(digits)
// 0x09 的 0 是推行 A。停车画面独立于车辆上报的实际档位。
const GEAR_LABELS: Record<string, string> = {
  P: 'PARK',
  A: '推行',
  '1': 'ECO',
  '2': 'DRIVE',
  '3': 'SPORT',
}
const gearLabel = computed(() => GEAR_LABELS[props.readings.gear ?? ''] ?? 'RAW')
const hudGear = computed(() => live.value ? props.readings.gear : null)
const HUD_PALETTES: Record<string, [string, string]> = {
  P: ['#bfe8ee', '191, 232, 238'],
  A: ['#9ad0ff', '154, 208, 255'],
  '1': ['#6ff3c5', '111, 243, 197'],
  '2': ['#68bcff', '104, 188, 255'],
  '3': ['#ff735b', '255, 115, 91'],
}
const hudPalette = computed(() => theme.value === 'moto' ? ['#77dbff', '119, 219, 255'] : HUD_PALETTES[hudGear.value ?? ''] ?? ['#c0a3ff', '192, 163, 255'])
const gearShift = ref(0)
const gearShifting = ref(false)
let gearShiftTimer: ReturnType<typeof setTimeout> | null = null
watch([hudGear, () => props.telemetrySession, appActive, theme], ([gear, session, active, currentTheme], [previous, previousSession, wasActive, previousTheme]) => {
  if (gearShiftTimer) clearTimeout(gearShiftTimer)
  gearShifting.value = false
  if (!active || !wasActive || !motionTheme.value || currentTheme !== previousTheme || !gear || !previous || session !== previousSession || gear === previous) return
  gearShift.value++
  gearShifting.value = true
  gearShiftTimer = setTimeout(() => { gearShifting.value = false }, 700)
})
function primaryAction() {
  if (
    !props.connection.available ||
    props.connection.nativeStatus === 'unsupported'
  )
    return emit('action', 'help')
  if (['denied', 'off'].includes(props.connection.nativeStatus))
    return emit('action', 'settings')
  if (!props.connection.connected) return emit('action', 'connect')
  if (!props.connection.authenticated) return emit('action', 'pair')
  emit('start')
}
function openOptions() {
  if (cockpit.locked) return
  prepareDialog(options.value)
  options.value?.showModal()
}
function setTheme(next: RideTheme) {
  if (cockpit.locked) return
  theme.value = next
  localStorage.setItem('fz110.ride.theme', next)
}

const THEME_NAMES: Record<RideTheme, string> = {
  track: '赛车仪表',
  color: '彩屏仪表',
  dial: '摩托表盘',
  hud: '脉冲档域',
  moto: 'Moto Sport',
}
const toast = ref('')
let toastTimer: ReturnType<typeof setTimeout> | null = null
function showToast(text: string, ms = 1400) {
  toast.value = text
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (toast.value = ''), ms)
}
function cycleTheme(step = 1) {
  if (cockpit.locked) return
  const i = THEMES.indexOf(theme.value)
  const next = THEMES[(i + step + THEMES.length) % THEMES.length]
  setTheme(next)
  showToast(THEME_NAMES[next])
}

let swipeStart: { x: number; y: number; id: number } | null = null
function swipeDown(event: PointerEvent) {
  if (cockpit.locked || event.pointerType === 'mouse') return
  swipeStart = { x: event.clientX, y: event.clientY, id: event.pointerId }
}
function swipeUp(event: PointerEvent) {
  if (cockpit.locked) { swipeStart = null; return }
  if (!swipeStart || swipeStart.id !== event.pointerId) return
  const dx = event.clientX - swipeStart.x
  const dy = event.clientY - swipeStart.y
  swipeStart = null
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5)
    cycleTheme(dx < 0 ? 1 : -1)
}

const modeName = computed(() =>
  props.connection.displayMode === 'native' ? 'App 本地版' : '在线网页版',
)
const switchTarget = computed(() =>
  props.connection.displayMode === 'native' ? '在线网页版' : 'App 本地版',
)
function alertChanged(event: Event) {
  const input = event.target as HTMLInputElement
  const next = Math.min(99, Math.max(0, Math.round(Number(input.value) || 0)))
  input.value = String(next)
  emit('alert', next)
}
function optionAction(action: RideAction) {
  if (cockpit.locked) return
  options.value?.close()
  emit('action', action)
}
function toggleDemo() {
  if (cockpit.locked) return
  options.value?.close()
  emit('demo')
}
function openTools() {
  if (cockpit.locked) return
  options.value?.close()
  emit('action', 'tools')
}
function openArchive() {
  if (cockpit.locked) return
  options.value?.close()
  archiveDialog.value?.open()
}
function lockCockpit() {
  cancelUnlock()
  cockpit.locked = true
}
function changeAutoCockpit(event: Event) {
  autoCockpit.value = (event.target as HTMLInputElement).checked
  try { localStorage.setItem('fz110.ride.autoCockpit', autoCockpit.value ? 'on' : 'off') } catch {}
}
function cancelUnlock() {
  if (unlockTimer) clearInterval(unlockTimer)
  unlockTimer = null
  unlockPointer = null
  unlockProgress.value = 0
}
function startUnlock() {
  if (!cockpit.locked || unlockTimer) return
  unlockStartedAt = performance.now()
  unlockTimer = setInterval(() => {
    unlockProgress.value = Math.min(1, (performance.now() - unlockStartedAt) / 1600)
    if (unlockProgress.value >= 1) {
      cancelUnlock()
      unlockCockpit(cockpit)
      showToast('已退出座舱，可调整仪表', 1800)
    }
  }, 40)
}
function unlockDown(event: PointerEvent) {
  if (event.button !== 0) return
  unlockPointer = event.pointerId
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  startUnlock()
}
function unlockMove(event: PointerEvent) {
  if (unlockPointer !== event.pointerId) return
  const r = (event.currentTarget as HTMLElement).getBoundingClientRect()
  if (event.clientX < r.left - 12 || event.clientX > r.right + 12 || event.clientY < r.top - 12 || event.clientY > r.bottom + 12) cancelUnlock()
}
function unlockKey(event: KeyboardEvent) {
  if (![' ', 'Enter'].includes(event.key)) return
  event.preventDefault()
  if (!event.repeat) startUnlock()
}
const COCKPIT_DISCONNECT_EXIT_MS = 10_000
let disconnectedSince: number | null = null
watch([speed, live, now, autoCockpit], () => {
  const at = Date.now()
  updateCockpit(cockpit, speed.value, live.value, autoCockpit.value && !props.demo, at)
  if (!cockpit.locked || props.demo || props.connection.connected) {
    disconnectedSince = null
    return
  }
  disconnectedSince ??= at
  if (at - disconnectedSince >= COCKPIT_DISCONNECT_EXIT_MS) {
    disconnectedSince = null
    cancelUnlock()
    unlockCockpit(cockpit)
    showToast('车辆已断开，已退出座舱', 2400)
  }
})
watch(() => cockpit.locked, locked => {
  if (!locked) return
  swipeStart = null
  options.value?.close()
  archiveDialog.value?.close()
  showToast('骑行座舱已开启 · 长按底部退出', 2200)
})
const removeActivityListener = onAppActivityChange(active => {
  if (!active) cancelUnlock()
  clearNitro()
})
onMounted(() => {
  prepareDialog(options.value)
  clock = setInterval(() => {
    now.value = Date.now()
    if (now.value - props.updatedAt > 500) {
      accelLevel.value = 0
      slowingLevel.value = 0
    }
  }, 500)
  nitroTimer = setInterval(tickNitro, 100)
  const params = new URLSearchParams(location.search)
  if (params.has('switched')) {
    params.delete('switched')
    const query = params.toString()
    history.replaceState(null, '', `${location.pathname}${query ? `?${query}` : ''}`)
    if (props.connection.nativeContainer)
      showToast(`已进入${modeName.value}，请重新连接车辆`, 2600)
  }
})
onBeforeUnmount(() => {
  cancelUnlock()
  if (gearShiftTimer) clearTimeout(gearShiftTimer)
  removeActivityListener()
  if (clock) clearInterval(clock)
  if (nitroTimer) clearInterval(nitroTimer)
  if (toastTimer) clearTimeout(toastTimer)
  options.value?.close()
})
</script>

<template>
  <main
    class="ride-screen"
    :class="[
      `ride-${theme}`,
      {
        'ride-live': live,
        'ride-connecting': connection.busy,
        'ride-over': overLimit,
        'ride-cockpit': cockpit.locked,
        'ride-nitro-on': motionTheme ? hudBoost : nitroActive,
        'ride-nitro-show': nitroStyle === 'show',
        'ride-motion': motionTheme,
        'ride-hud-overload': motionTheme && hudOverload,
        'ride-hud-shifting': motionTheme && gearShifting,
        'ride-hud-parked': motionTheme && hudParked,
        'ride-effect-always': motionTheme && hudVisual.always,
      },
    ]"
    :style="{
      '--nitro-intensity': nitroAppearance.intensity,
      '--nitro-period': `${nitroAppearance.period}s`,
      '--hud-sprint': motionTheme ? hudSprint : 0,
      '--hud-edges': motionTheme ? Math.max(hudVisual.edges, hudSprint) : 0,
      '--hud-brake': motionTheme && hudMoving ? slowingLevel : 0,
      '--hud-pace': motionTheme && hudMoving ? speedFill / 100 : 0,
      '--hud-tone': hudPalette[0],
      '--hud-rgb': hudPalette[1],
    }"
    aria-label="骑行仪表"
  >
    <HudSprint
      v-if="motionTheme"
      :key="theme"
      :class="{ 'moto-motion': theme === 'moto' }"
      :speed="speed"
      :intensity="hudSprint"
      :edge-level="hudVisual.edges"
      :slowing="hudMoving ? slowingLevel : 0"
      :boost="hudBoost"
      :overload="hudOverload"
      :shift="gearShift"
      :tone="hudPalette[1]"
      :session="telemetrySession"
      :style-mode="nitroStyle"
      :always="hudVisual.always"
    />
    <template v-else>
      <i class="ride-nitro-flare left" aria-hidden="true" /><i class="ride-nitro-flare right" aria-hidden="true" />
    </template>
    <Transition name="ride-toast">
      <div v-if="slipRecent" class="ride-slip" role="status">
        <b>TCS?</b><span>疑似打滑{{ slipCut ? ' · 动力已收回' : '' }}</span>
      </div>
    </Transition>
    <header class="ride-header">
      <div class="ride-brand">
        <svg viewBox="0 0 32 32" aria-hidden="true">
          <path d="M7 7h20l-4 6H13l-3 5h11l-4 6H2z" fill="currentColor" /></svg
        ><strong>FZ110<span> / </span><small>RIDE</small></strong>
      </div>
      <div class="ride-link" :class="{ linked: connection.connected }">
        <span class="ride-link-dot" /><DashIcon
          name="bluetooth"
          :size="15"
        /><span>{{ status }}</span
        ><span class="ride-signal" aria-hidden="true"
          ><i /><i /><i /><i
        /></span>
      </div>      <div class="ride-header-actions">
        <span v-if="cockpit.locked" class="ride-cockpit-badge"><DashIcon name="lock" :size="14" />骑行座舱</span>
        <time>{{ time }}</time
        ><button
          v-if="!cockpit.locked"
          class="ride-icon-button"
          aria-label="仪表设置与工具"
          @click="openOptions"
        >
          <DashIcon name="settings" :size="21" />
        </button>
      </div>
    </header>

    <div
      v-if="motionTheme"
      class="ride-hud-board"
      @pointerdown="swipeDown"
      @pointerup="swipeUp"
      @pointercancel="swipeStart = null"
    >
      <component
        :is="theme === 'moto' ? MotoCluster : PulseCluster"
        :speed="speed"
        :readings="readings"
        :power-fresh="powerLive"
        :gear="hudGear"
        :gear-label="gearLabel"
        :shifting="gearShifting"
        :shift="gearShift"
        :boost="hudBoost"
        :overload="hudOverload"
        :parked="hudParked"
        :effect-always="hudVisual.always"
        :over-limit="overLimit"
        :nitro="nitro"
        :nitro-label="nitroLabel"
        :nitro-caption="nitroCaption"
        :trip="tripKm"
        :top-speed="updatedAt ? topSpeed : null"
      />
    </div>

    <div
      v-if="!motionTheme"
      class="ride-speed-strip"
      :aria-label="`速度条，刻度 0 至 ${RIDE_MAX_SPEED} 公里每小时`"
    >
      <div class="ride-strip-label">
        <span>SPEED <b>km/h</b></span
        ><span>FZ PERFORMANCE</span>
      </div>
      <div class="ride-segments">
        <i
          v-for="i in SEGMENTS"
          :key="i"
          :class="{
            lit: i <= segments,
            warm: i > segmentAt(RIDE_WARM_SPEED),
            hot: i > segmentAt(RIDE_HOT_SPEED),
          }"
          :style="{ '--segment': i }"
        />
      </div>
      <div class="ride-strip-scale">
        <span v-for="mark in stripMarks" :key="mark">{{ mark }}</span>
      </div>
    </div>

    <div
      v-if="!motionTheme"
      class="ride-cluster"
      @pointerdown="swipeDown"
      @pointerup="swipeUp"
      @pointercancel="swipeStart = null"
    >
      <aside class="ride-left-pod" :class="{ 'ride-has-nitro': nitro.enabled }">
        <div class="ride-pod-label">
          <DashIcon name="gauge" :size="17" />DRIVE MODE
        </div>
        <div class="ride-gear">
          <strong
            :class="{ 'ride-gear-raw': live && (readings.gear?.length ?? 0) > 1 }"
            >{{ live ? (hudGear ?? '—') : '—' }}</strong
          ><span>{{
            live ? gearLabel : 'STANDBY'
          }}</span>
        </div>
        <div class="ride-voltage">
          <span>电池电压</span
          ><strong
            >{{ value(live ? readings.voltage : null, 1)
            }}<small>V</small></strong
          >
        </div>
        <div
          v-if="nitro.enabled"
          class="ride-nitro"
          :class="{ ready: live && nitro.ready, active: nitroActive }"
          :role="live && nitro.level !== null ? 'meter' : 'status'"
          :aria-label="nitroLabel"
          :aria-valuetext="live && nitro.level !== null ? `${nitroLabel} ${Math.round(nitro.level)}%，${nitroCaption}` : nitroCaption"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-valuenow="live && nitro.level !== null ? Math.round(nitro.level) : undefined"
        >
          <div class="ride-nitro-head">
            <span>NITRO<b>{{ nitroLabel }}</b></span
            ><em>{{ nitroCaption }}</em>
          </div>
          <div class="ride-nitro-bar">
            <i :style="{ width: `${live ? nitro.level ?? 0 : 0}%` }" /><span />
          </div>
        </div>
      </aside>
      <div v-if="theme === 'dial'" class="ride-speed-stage ride-dial-stage">
        <svg
          class="ride-dial"
          viewBox="0 0 400 400"
          role="img"
          :aria-label="speed === null ? '当前车速未知' : `当前车速 ${speed.toFixed(1)} 公里每小时`"
        >
          <defs>
            <radialGradient id="ride-dial-face" cx="50%" cy="45%" r="60%">
              <stop offset="0" stop-color="#231b12" />
              <stop offset="1" stop-color="#0b0907" />
            </radialGradient>
          </defs>
          <circle :cx="DIAL_C" :cy="DIAL_C" :r="DIAL_R + 14" class="ride-dial-bezel" />
          <circle :cx="DIAL_C" :cy="DIAL_C" :r="DIAL_R + 4" fill="url(#ride-dial-face)" />
          <path :d="dialTrack" class="ride-dial-track" pathLength="100" />
          <path :d="dialRedZone" class="ride-dial-red" />
          <path
            :d="dialTrack"
            class="ride-dial-fill"
            pathLength="100"
            :stroke-dasharray="`${speedFill} 100`"
          />
          <line
            v-for="tick in dialTicks"
            :key="tick.kmh"
            :x1="tick.inner.x"
            :y1="tick.inner.y"
            :x2="tick.outer.x"
            :y2="tick.outer.y"
            class="ride-dial-tick"
            :class="{ major: tick.major, hot: tick.hot }"
          />
          <text
            v-for="label in dialLabels"
            :key="label.kmh"
            :x="label.x"
            :y="label.y"
            class="ride-dial-label"
            :class="{ hot: label.kmh >= RIDE_HOT_SPEED }"
            text-anchor="middle"
            dominant-baseline="central"
          >
            {{ label.kmh }}
          </text>
          <text :x="DIAL_C" y="138" class="ride-dial-unit" text-anchor="middle">km/h</text>
          <g
            class="ride-dial-needle"
            :style="{ transform: `rotate(${needleAngle}deg)` }"
          >
            <polygon
              :points="`${DIAL_C - 26},${DIAL_C - 3} ${DIAL_C + DIAL_R - 22},${DIAL_C - 1} ${DIAL_C + DIAL_R - 22},${DIAL_C + 1} ${DIAL_C - 26},${DIAL_C + 3}`"
            />
          </g>
          <circle :cx="DIAL_C" :cy="DIAL_C" r="15" class="ride-dial-hub" />
          <circle :cx="DIAL_C" :cy="DIAL_C" r="5" class="ride-dial-hub-dot" />
          <text
            :x="DIAL_C"
            y="300"
            class="ride-dial-digits"
            :class="{ empty: speed === null }"
            text-anchor="middle"
          >
            {{ speed === null ? '—' : Math.round(speed) }}
          </text>
          <text :x="DIAL_C" y="332" class="ride-dial-caption" text-anchor="middle">
            {{
              overLimit
                ? '已超过提醒车速'
                : live
                  ? 'LIVE'
                  : connection.connected
                    ? '等待实时数据'
                    : '准备出发'
            }}
          </text>
        </svg>
        <EnergyRibbon class="ride-dial-energy" :power="readings.power" :fresh="powerLive" :gear="readings.gear" />
      </div>
      <div v-else class="ride-speed-stage">
        <div class="ride-horizon" aria-hidden="true"><span /><span /></div>
        <div class="ride-speed-caption">
          <span class="ride-tiny-light" />{{
            overLimit
              ? '已超过提醒车速'
              : live
                ? '当前车速'
                : connection.connected
                  ? '等待实时数据'
                  : '准备出发'
          }}
        </div>
        <div
          class="ride-speed-value"
          :class="{ empty: speed === null }"
          aria-label="当前车速"
        >
          <strong>{{ speed === null ? '—' : Math.floor(speed) }}</strong><span
            v-if="speed !== null"
            class="ride-speed-decimal"
            >.{{ Math.round((speed % 1) * 10) % 10 }}</span
          >
        </div>
        <span class="ride-kmh">km/h</span>
        <EnergyRibbon class="ride-live-energy" :power="readings.power" :fresh="powerLive" :gear="readings.gear" />
      </div>
      <aside
        class="ride-right-pod"
        :class="{
          'battery-low': readings.battery !== null && readings.battery < 20,
        }"
      >
        <div class="ride-pod-label">
          <DashIcon name="battery" :size="19" />BATTERY
        </div>
        <div class="ride-battery-value">
          <strong>{{ value(live ? readings.battery : null) }}</strong><span
            >%</span
          >
        </div>
        <div class="ride-battery-bars" aria-hidden="true">
          <i
            v-for="i in 10"
            :key="i"
            :class="{
              filled:
                live &&
                readings.battery !== null &&
                i <= Math.ceil(readings.battery / 10),
            }"
          />
        </div>
        <span class="ride-battery-caption">{{
          readings.battery !== null && readings.battery < 20 && live
            ? '低电量'
            : '剩余电量'
        }}</span>
      </aside>
    </div>

    <div v-if="!motionTheme" class="ride-metrics">
      <div>
        <span><DashIcon name="route" :size="15" />预计续航</span
        ><strong
          >{{ value(live ? readings.range : null, 1) }}<small>km</small></strong
        >
      </div>
      <div>
        <span
          ><DashIcon name="power" :size="15" />{{
            readings.power !== null && readings.power < 0 && powerLive
              ? '能量回收'
              : '实时功率'
          }}</span
        ><strong
          >{{ value(powerLive ? readings.power : null) }}<small>W</small></strong
        >
      </div>
      <div>
        <span><DashIcon name="flag" :size="15" />本次里程</span
        ><strong>{{ value(tripKm, 2) }}<small>km</small></strong>
      </div>
      <div>
        <span><DashIcon name="trophy" :size="15" />本次极速</span
        ><strong
          >{{ updatedAt ? value(topSpeed, 1) : '—' }}<small>km/h</small></strong
        >
      </div>
    </div>

    <footer v-if="cockpit.locked" class="ride-footer ride-cockpit-footer">
      <div class="ride-cockpit-record"><span :class="{ recording: archive.recording.value }" /><div><strong>{{ recordingLabel }}</strong><small>{{ live ? rideTime : status }}</small></div></div>
      <button class="ride-unlock" :style="{ '--unlock-progress': unlockProgress }" aria-label="按住 1.6 秒退出骑行座舱" @pointerdown="unlockDown" @pointermove="unlockMove" @pointerup="cancelUnlock" @pointercancel="cancelUnlock" @lostpointercapture="cancelUnlock" @keydown="unlockKey" @keyup="cancelUnlock" @blur="cancelUnlock" @contextmenu.prevent @click.prevent>
        <i aria-hidden="true" /><DashIcon name="lock" :size="16" /><span>{{ unlockProgress ? '继续按住…' : '长按退出座舱' }}</span>
      </button>
    </footer>
    <footer v-else class="ride-footer">
      <div class="ride-footer-status">
        <span class="ride-footer-mark" :class="{ active: live }"
          ><DashIcon :name="live ? 'check' : 'bluetooth'" :size="16"
        /></span>
        <div>
          <strong>{{
            live ? connection.serial || 'FZ110 已连接' : status
          }}</strong>
          <p>{{ live ? recordingLabel + ' · ' + hint : hint }}</p>
        </div>
      </div>
      <button
        v-if="!live"
        class="ride-connect-button"
        :disabled="
          connection.busy ||
          connection.switchingMode ||
          connection.nativeStatus === 'initializing'
        "
        @click="primaryAction"
      >
        <span
          v-if="connection.busy || connection.switchingMode"
          class="ride-spinner"
        /><DashIcon v-else name="bluetooth" :size="19" />{{ actionLabel
        }}<DashIcon v-if="!connection.busy" name="arrow" :size="17" />
      </button>
      <button v-else-if="demo" class="ride-demo-exit" @click="emit('demo')">
        退出演示
      </button>
      <div v-else class="ride-session-time">
        <DashIcon :name="awake ? 'sun' : 'clock'" :size="16" /><span>{{
          rideTime
        }}</span
        ><b>RIDE ON.</b>
      </div>
    </footer>
    <Transition name="ride-toast">
      <div v-if="toast" class="ride-toast" role="status">{{ toast }}</div>
    </Transition>
    <Transition name="ride-switch">
      <div v-if="connection.switchingMode" class="ride-switching" role="status">
        <span class="ride-switching-ring" />
        <strong>正在切换到{{ switchTarget }}</strong>
        <small>{{
          switchTarget === '在线网页版'
            ? '从网上加载最新页面，需要联网'
            : '使用 App 内置页面，不需要联网'
        }}</small>
      </div>
    </Transition>
  </main>
  <dialog
    ref="options"
    class="app-dialog ride-options"
    aria-labelledby="ride-options-title"
  >
    <div class="dialog-top">
      <div>
        <div class="eyebrow">MAKE IT YOUR RIDE</div>
        <h2 id="ride-options-title">仪表设置</h2>
      </div>
      <button
        class="icon-button"
        aria-label="关闭仪表设置"
        @click="options?.close()"
      >
        <DashIcon name="close" />
      </button>
    </div>
    <div class="ride-option-row">
      <label for="ride-auto-cockpit">自动进入骑行座舱<small>起步后锁住菜单与滑动，长按退出；断连 10 秒自动退出，演示模式不自动进入</small></label>
      <input id="ride-auto-cockpit" class="ride-toggle" type="checkbox" :checked="autoCockpit" @change="changeAutoCockpit" />
    </div>
    <div class="ride-option-row ride-option-themes">
      <span>仪表风格</span>
      <div class="segmented ride-theme-grid">
        <button
          v-for="t in THEMES"
          :key="t"
          :class="{ active: theme === t }"
          :aria-pressed="theme === t"
          @click="setTheme(t)"
        >
          {{ THEME_NAMES[t] }}
        </button>
      </div>
    </div>
    <div class="ride-option-row">
      <span>氮气风格动效<small>原厂：页面只跟车上 0x5E 余量/喷射同步，读不到就停，不改车。模拟：按车速假装充能，仅展示</small></span>
      <div class="segmented">
        <button
          v-for="m in NITRO_MODES"
          :key="m"
          :class="{ active: nitroMode === m }"
          :aria-pressed="nitroMode === m"
          @click="setNitroMode(m)"
        >
          {{ NITRO_MODE_NAMES[m] }}
        </button>
      </div>
    </div>
    <div v-if="motionTheme" class="ride-option-row ride-effect-options">
      <span>屏幕氮气特效<small>跟随氮气：巡航保留边缘流光，喷射跟随所选原厂或模拟数据。常开：停车也展示。断连后停止</small></span>
      <div class="segmented">
        <button v-for="mode in EFFECT_MODES" :key="mode" :class="{ active: effectMode === mode }" :aria-pressed="effectMode === mode" @click="setEffectMode(mode)">{{ EFFECT_NAMES[mode] }}</button>
      </div>
    </div>
    <div class="ride-option-row">
      <span>动效强度<small>骑行柔和，展示增强换挡光幕和氮气流光</small></span>
      <div class="segmented">
        <button v-for="style in (['ride', 'show'] as const)" :key="style" :class="{ active: nitroStyle === style }" :aria-pressed="nitroStyle === style" @click="setNitroStyle(style)">{{ style === 'ride' ? '骑行' : '展示' }}</button>
      </div>
    </div>
    <div class="ride-option-row">
      <label for="ride-speed-alert">车速提醒 <small>0 为关闭</small></label>
      <div class="alert-input">
        <input
          id="ride-speed-alert"
          type="number"
          min="0"
          max="99"
          inputmode="numeric"
          :value="alertSpeed"
          @input="alertChanged"
          @blur="alertChanged"
        /><span>km/h</span>
      </div>
    </div>
    <p class="ride-option-note">
      连接成功后自动读取数据并保持屏幕常亮。支持横屏、竖屏，断开连接时隐藏实时读数。
    </p>
    <div class="ride-option-buttons">
      <button class="button" @click="lockCockpit"><DashIcon name="lock" :size="17" />立即进入骑行座舱<DashIcon name="arrow" :size="16" /></button>
      <button class="button" @click="openArchive"><DashIcon name="history" :size="17" />骑行档案与回放 <span class="ride-archive-count">{{ archive.count.value }} 次</span><DashIcon name="arrow" :size="16" /></button>
      <button
        class="button"
        :disabled="!demo && (connection.connected || connection.busy)"
        @click="toggleDemo"
      >
        <DashIcon name="play" :size="17" />{{
          demo ? '退出演示模式' : '演示模式（模拟骑行数据）'
        }}<DashIcon name="arrow" :size="16" /></button
      ><button class="button" :disabled="connection.busy" @click="openTools">
        <DashIcon name="tool" :size="17" />数据记录与调试工具<DashIcon
          name="arrow"
          :size="16"
        /></button
      ><button
        v-if="connection.nativeContainer"
        class="button"
        :disabled="connection.busy || connection.switchingMode"
        @click="optionAction('mode')"
      >
        <DashIcon name="swap" :size="17" />切换到{{ switchTarget
        }}<DashIcon name="arrow" :size="16" /></button
      ><button
        v-if="connection.connected"
        class="button ride-disconnect"
        :disabled="connection.busy"
        @click="optionAction('disconnect')"
      >
        断开车辆连接
      </button>
    </div>
    <p v-if="connection.nativeContainer" class="footnote">
      当前：<b>{{ modeName }}</b>。App 本地版不用联网，打开就用；在线网页版加载你在网上发布的最新页面。两者切换会断开车辆，需要重新连接。
    </p>
  </dialog>
  <RideArchive ref="archiveDialog" :archive="archive" />
</template>

<style src="./ride.css"></style>
