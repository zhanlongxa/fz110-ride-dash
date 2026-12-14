import { createAccelerationState, observeAcceleration, type AccelerationState } from './acceleration'

// DIS 0x5E on FZ110 (ride log 2026-12-11): byte 0 = tank 0–100, byte 1 = 0 while boosting (draining), 1 while idle/recharging.
// Other Ninebot models use byte 1 as an "open" flag, so this mapping is FZ110-specific.
export type NitroMode = 'auto' | 'sim' | 'off'
export type NitroStyle = 'ride' | 'show'
export type NitroPhase = 'idle' | 'attack' | 'sustain' | 'release'

export interface NitroInput {
  now: number
  session: string
  speed: number | null
  speedUpdatedAt: number
  power: number | null
  factoryPercent: number | null
  factoryBoost: boolean | null
  factoryUpdatedAt: number
  factoryVerified: boolean
}

export interface NitroReading {
  enabled: boolean
  source: 'factory' | 'sim' | 'none'
  level: number | null
  ready: boolean
  active: boolean
  intensity: number
  phase: NitroPhase
}

export const NITRO_UNLOCK_LEVEL = 60
export const NITRO_FACTORY_TTL_MS = 3000
const DRAIN_PER_S = 8
const CRUISE_RECHARGE_PER_S = 3
const REGEN_RECHARGE_PER_S = 8
const RECHARGE_DELAY_S = 3
const GRACE_S = 0.25
const RELEASE_S = 0.6

export interface NitroState {
  session: string | null
  mode: NitroMode | null
  source: NitroReading['source']
  motion: AccelerationState
  level: number
  locked: boolean
  active: boolean
  graceS: number
  rechargeDelayS: number
  intensity: number
  phase: NitroPhase
  phaseS: number
  releaseFrom: number
}

export function createNitroState(): NitroState {
  return {
    session: null, mode: null, source: 'none', motion: createAccelerationState(),
    level: 100, locked: false, active: false, graceS: 0, rechargeDelayS: 0,
    intensity: 0, phase: 'idle', phaseS: 0, releaseFrom: 0,
  }
}

export function resetNitroMotion(state: NitroState) {
  state.motion = createAccelerationState()
  state.source = 'none'
  state.active = false
  state.graceS = 0
  state.intensity = 0
  state.phase = 'idle'
  state.phaseS = 0
  state.releaseFrom = 0
}

export function hasFreshNitroData(updatedAt: number, now: number) {
  return Number.isFinite(updatedAt) && Number.isFinite(now) && updatedAt > 0 &&
    now - updatedAt >= -1000 && now - updatedAt < NITRO_FACTORY_TTL_MS
}

export function loadNitroMode(value: string | null): NitroMode {
  if (value === 'sim' || value === 'off') return value
  return 'auto'
}

export function decodeNitroRegister(bytes: Uint8Array) {
  if (bytes.length < 2) return { raw: null, percent: null, boost: null }
  return {
    raw: Array.from(bytes.slice(0, 2), byte => byte.toString(16).padStart(2, '0').toUpperCase()).join(' '),
    percent: bytes[0] <= 100 ? bytes[0] : null,
    boost: bytes[1] <= 1 ? bytes[1] === 0 : null,
  }
}

export function nitroVisual(intensity: number, style: NitroStyle) {
  const level = Number.isFinite(intensity) ? Math.min(1, Math.max(0, intensity)) : 0
  return { intensity: level * (style === 'show' ? 1 : 0.52), period: 1.8 - level * 0.9 }
}

function endBurst(state: NitroState) {
  state.active = false
  state.graceS = 0
  state.rechargeDelayS = RECHARGE_DELAY_S
  if (state.level < NITRO_UNLOCK_LEVEL) state.locked = true
}

function envelope(state: NitroState, dt: number) {
  if (state.active) {
    if (state.phase !== 'attack' && state.phase !== 'sustain') {
      state.phase = 'attack'
      state.phaseS = 0
    }
    state.phaseS += dt
    const target = Math.min(1, 0.22 + Math.max(0, state.motion.accel) / 11 * 0.78)
    if (state.phase === 'attack' && state.phaseS < 0.18)
      state.intensity += (Math.max(0.65, target) - state.intensity) * (1 - Math.exp(-dt / 0.07))
    else {
      state.phase = 'sustain'
      state.intensity += (target - state.intensity) * (1 - Math.exp(-dt / 0.22))
    }
  } else if (state.phase === 'attack' || state.phase === 'sustain') {
    state.phase = 'release'
    state.phaseS = 0
    state.releaseFrom = state.intensity
  } else if (state.phase === 'release') {
    state.phaseS += dt
    const t = Math.min(1, state.phaseS / RELEASE_S)
    state.intensity = state.releaseFrom * (1 - t * t * (3 - 2 * t))
    if (t >= 1) { state.phase = 'idle'; state.intensity = 0 }
  }
}

export function stepNitro(state: NitroState, input: NitroInput, mode: NitroMode, dtSeconds: number): NitroReading {
  const idle = (): NitroReading => ({ enabled: mode !== 'off', source: 'none', level: null, ready: false, active: false, intensity: 0, phase: 'idle' })
  if (state.session !== input.session) {
    Object.assign(state, createNitroState(), { session: input.session })
  }
  if (state.mode !== mode) {
    resetNitroMotion(state)
    state.mode = mode
  }
  if (mode === 'off') { resetNitroMotion(state); return idle() }
  const age = input.now - input.speedUpdatedAt
  if (!Number.isFinite(input.now) || !Number.isFinite(input.speedUpdatedAt) ||
      input.speedUpdatedAt <= 0 || age < -1000 || age >= 3000 ||
      input.speed === null || !Number.isFinite(input.speed) || input.speed < 0 || input.speed >= 300) {
    resetNitroMotion(state)
    return idle()
  }
  const dt = Number.isFinite(dtSeconds) ? Math.min(0.5, Math.max(0, dtSeconds)) : 0
  if (dtSeconds > 1) resetNitroMotion(state)
  const factoryFresh = input.factoryVerified &&
    hasFreshNitroData(input.factoryUpdatedAt, input.now) &&
    input.factoryPercent !== null && Number.isFinite(input.factoryPercent) &&
    input.factoryPercent >= 0 && input.factoryPercent <= 100 && typeof input.factoryBoost === 'boolean'
  // 原厂模式只跟车上 0x5E，不再悄悄退回模拟，避免页面和车辆不同步。
  if (mode === 'auto' && !factoryFresh) {
    resetNitroMotion(state)
    state.source = 'none'
    return { enabled: true, source: 'none', level: null, ready: false, active: false, intensity: 0, phase: 'idle' }
  }
  const source = mode === 'auto' ? 'factory' : 'sim'
  if (state.source !== source) {
    resetNitroMotion(state)
    state.source = source
  }
  observeAcceleration(state.motion, input.speedUpdatedAt, input.speed, input.power)
  const braking = input.speed < 3 || (input.power !== null && input.power < -35)
  let ready: boolean
  let level: number
  if (source === 'factory') {
    level = input.factoryPercent!
    // Byte 1 still reads 0 with an empty tank while the throttle is held; that is not a boost.
    state.active = !!input.factoryBoost && level > 0 && !braking
    ready = level > 0
  } else {
    const motionRecent = input.now - input.speedUpdatedAt < 1000
    const hold = motionRecent && state.motion.strong && !braking
    if (state.active) {
      state.level = Math.max(0, state.level - DRAIN_PER_S * dt)
      if (state.level <= 0 || braking) endBurst(state)
      else if (!hold) {
        state.graceS += dt
        if (state.graceS >= GRACE_S) endBurst(state)
      } else state.graceS = 0
    } else if (hold && !state.locked && state.level >= NITRO_UNLOCK_LEVEL) {
      state.active = true
      state.graceS = 0
    } else {
      if (state.rechargeDelayS > 0) state.rechargeDelayS = Math.max(0, state.rechargeDelayS - dt)
      else state.level = Math.min(100, state.level + (input.power !== null && input.power < -40 ? REGEN_RECHARGE_PER_S : CRUISE_RECHARGE_PER_S) * dt)
      if (state.locked && state.level >= NITRO_UNLOCK_LEVEL) state.locked = false
    }
    level = state.level
    ready = state.active || (!state.locked && level >= NITRO_UNLOCK_LEVEL)
  }
  envelope(state, dt)
  return { enabled: true, source, level, ready, active: state.active, intensity: state.intensity, phase: state.phase }
}
