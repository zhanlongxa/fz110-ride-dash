// FZ110 exposes one wheel speed (assumed rear) and no verified TCS register, so slip is inferred:
// the wheel gains speed faster than the bike can, optionally followed by the controller pulling power.
export const SLIP_ACCEL_KMH_S = 25
const SLIP_MIN_GAIN_KMH = 4
const WINDOW_MIN_MS = 150
const WINDOW_MAX_MS = 700
const HISTORY_MS = 1500
const COOLDOWN_MS = 3000
const CUT_WATCH_MS = 1200
const CUT_RATIO = 0.5
const MAX_GAP_MS = 3000

export interface SlipEvent {
  at: number
  speed: number
  accel: number
  peakPower: number | null
  powerCut: boolean
}

interface Sample { at: number; speed: number; power: number | null }

export class TractionMonitor {
  private samples: Sample[] = []
  private last: SlipEvent | null = null

  reset() {
    this.samples = []
    this.last = null
  }

  // Returns a new event once per slip; later samples may still set `powerCut` on that same object.
  observe(at: number, speed: number, power: number | null): SlipEvent | null {
    if (!Number.isFinite(at) || !Number.isFinite(speed) || speed < 0 || speed >= 300) {
      this.reset()
      return null
    }
    const previous = this.samples.at(-1)
    if (previous && at <= previous.at) return null
    if (previous && at - previous.at > MAX_GAP_MS) this.samples = []
    const watts = power !== null && Number.isFinite(power) && Math.abs(power) <= 20000 ? power : null
    this.samples.push({ at, speed, power: watts })
    while (this.samples.length && at - this.samples[0].at > HISTORY_MS) this.samples.shift()

    const open = this.last
    if (open && !open.powerCut && at - open.at <= CUT_WATCH_MS && watts !== null) {
      if (watts > (open.peakPower ?? 0)) open.peakPower = watts
      else if (open.peakPower !== null && open.peakPower > 300 && watts < open.peakPower * CUT_RATIO)
        open.powerCut = true
    }
    if (open && at - open.at < COOLDOWN_MS) return null

    let rate = -Infinity
    let gain = 0
    for (const s of this.samples) {
      const dt = at - s.at
      if (dt < WINDOW_MIN_MS || dt > WINDOW_MAX_MS) continue
      const r = (speed - s.speed) / (dt / 1000)
      if (r > rate) { rate = r; gain = speed - s.speed }
    }
    // Hard braking also produces large wheel decelerations, so only implausible gains count.
    if (rate < SLIP_ACCEL_KMH_S || gain < SLIP_MIN_GAIN_KMH || speed < 3 || (watts !== null && watts < 0)) return null
    const event: SlipEvent = { at, speed, accel: rate, peakPower: watts, powerCut: false }
    this.last = event
    return event
  }
}
