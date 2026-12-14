export type RideAction =
  | 'connect'
  | 'pair'
  | 'disconnect'
  | 'tools'
  | 'mode'
  | 'settings'
  | 'help'

export interface RideReadings {
  speed: number | null
  power: number | null
  gear: string | null
  battery: number | null
  voltage: number | null
  range: number | null
  nosPercent: number | null
  nosBoost: boolean | null
}

export interface RideConnection {
  connected: boolean
  authenticated: boolean
  busy: boolean
  activity: 'connect' | 'pair' | null
  available: boolean
  serial: string
  message: string
  nativeStatus: string
  nativeMessage: string
  nativeContainer: boolean
  displayMode: 'native' | 'web'
  switchingMode: boolean
}

// The dashboard clock ticks every 500 ms while samples arrive faster, so a sample can be newer than `now`.
const CLOCK_LAG_MS = 1000

export function hasFreshSpeed(
  connected: boolean,
  running: boolean,
  updatedAt: number,
  now: number,
) {
  return (
    connected &&
    running &&
    updatedAt > 0 &&
    now - updatedAt >= -CLOCK_LAG_MS &&
    now - updatedAt < 3000
  )
}

export const RIDE_MAX_SPEED = 80
export const RIDE_WARM_SPEED = 50
export const RIDE_HOT_SPEED = 60

export function speedSegments(
  speed: number | null,
  count = 40,
  maximum = RIDE_MAX_SPEED,
) {
  return Math.max(
    0,
    Math.min(count, Math.ceil(((speed ?? 0) / maximum) * count)),
  )
}
