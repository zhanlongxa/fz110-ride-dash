export const STRONG_ACCEL_KMH_S = 4.5
const MAX_GAP_MS = 3000

export interface AccelerationState {
  at: number | null
  speed: number | null
  accel: number
  sustainedMs: number
  strong: boolean
}

export function createAccelerationState(): AccelerationState {
  return { at: null, speed: null, accel: 0, sustainedMs: 0, strong: false }
}

// Differentiate real telemetry timestamps, not the animation timer's ticks.
export function observeAcceleration(state: AccelerationState, at: number, speed: number, power: number | null) {
  const result = (started = false) => ({ accel: state.accel, strong: state.strong, started })
  if (!Number.isFinite(at) || !Number.isFinite(speed) || speed < 0 || speed >= 300) {
    Object.assign(state, createAccelerationState())
    return result()
  }
  if (state.at !== null && at <= state.at) return result()
  const dt = state.at === null ? 0 : at - state.at
  if (state.speed === null || dt <= 0 || dt > MAX_GAP_MS) {
    Object.assign(state, createAccelerationState(), { at, speed })
    return result()
  }
  const raw = Math.max(-40, Math.min(40, (speed - state.speed) / (dt / 1000)))
  state.accel += (raw - state.accel) * (1 - Math.exp(-dt / 350))
  state.at = at
  state.speed = speed
  const braking = speed < 3 || (power !== null && power < -35)
  const trigger = !braking && speed >= 8 && state.accel >= STRONG_ACCEL_KMH_S && (power === null || power > 100)
  const wasStrong = state.strong
  if (braking || state.accel < 0.6) {
    state.strong = false
    state.sustainedMs = 0
  } else if (!state.strong) {
    state.sustainedMs = trigger ? state.sustainedMs + dt : 0
    if (state.sustainedMs >= 350) state.strong = true
  }
  return result(state.strong && !wasStrong)
}
