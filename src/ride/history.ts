import { createAccelerationState, observeAcceleration } from './acceleration'
import { TractionMonitor, type SlipEvent } from './traction'

export type RideEndReason = 'recording' | 'stopped' | 'disconnected' | 'paused' | 'background' | 'navigation' | 'recovered' | 'manual' | 'demo'

export interface RideEvent {
  type: 'acceleration' | 'slip'
  at: number
  speed: number
  accel: number
  powerCut?: boolean
}

export interface RidePoint {
  at: number
  speed: number
  power: number | null
  voltage: number | null
  battery: number | null
  gear: string | null
  gapBefore?: boolean
}

export interface RideInput extends RidePoint {
  vehicle: string
  demo?: boolean
}

export interface RideSummary {
  version: 1
  id: string
  vehicle: string
  startedAt: number
  endedAt: number
  reason: RideEndReason
  distanceKm: number
  movingMs: number
  observedMs: number
  powerMs: number
  consumedWh: number
  recoveredWh: number
  topSpeed: number
  peakPower: number
  gapCount: number
  sampleCount: number
  firstBattery: number | null
  lastBattery: number | null
  accelerationCount?: number
  slipCount?: number
}

export interface RideRecord extends RideSummary {
  points: RidePoint[]
  events?: RideEvent[]
}

export const AUTO_STOP_MS = 180_000
export const MAX_SAMPLE_GAP_MS = 3000

export function summarizeRide(record: RideRecord): RideSummary {
  const { points, events, ...summary } = record
  return {
    ...summary,
    sampleCount: points.length,
    accelerationCount: events?.filter(e => e.type === 'acceleration').length ?? summary.accelerationCount ?? 0,
    slipCount: events?.filter(e => e.type === 'slip').length ?? summary.slipCount ?? 0,
  }
}

function cleanPoint(input: RidePoint): RidePoint {
  const finite = (n: number | null) => n !== null && Number.isFinite(n) ? n : null
  const watts = finite(input.power)
  const battery = finite(input.battery)
  return {
    at: input.at,
    speed: input.speed,
    power: watts !== null && Math.abs(watts) <= 20000 ? watts : null,
    voltage: finite(input.voltage),
    battery: battery !== null && battery >= 0 && battery <= 100 ? battery : null,
    gear: input.gear,
  }
}

// Pure recorder: all time comes from real samples, never from a playback clock.
export class RideRecorder {
  active: RideRecord | null = null
  private candidate: RideInput[] = []
  private previous: RidePoint | null = null
  private stoppedSince: number | null = null
  private motion = createAccelerationState()
  private traction = new TractionMonitor()
  private openSlip: { event: RideEvent; source: SlipEvent } | null = null

  ingest(input: RideInput): RideRecord | null {
    if (input.demo || !Number.isFinite(input.at) || !Number.isFinite(input.speed) || input.speed < 0 || input.speed >= 300)
      return null
    if (this.previous && input.at <= this.previous.at) return null
    let finished: RideRecord | null = null
    if (this.active && input.vehicle !== this.active.vehicle)
      finished = this.finish('disconnected')
    if (!this.active) {
      const previous = this.candidate.at(-1)
      if (previous && input.at <= previous.at) return finished
      if (input.speed < 2) this.candidate = []
      else {
        if (previous && (input.at - previous.at > MAX_SAMPLE_GAP_MS || input.vehicle !== previous.vehicle))
          this.candidate = []
        this.candidate.push(input)
        if (input.at - this.candidate[0].at >= 1500) {
          const start = this.candidate[0]
          this.active = {
            version: 1, id: `ride-${start.at}-${Math.random().toString(36).slice(2, 9)}`,
            vehicle: start.vehicle, startedAt: start.at, endedAt: start.at, reason: 'recording',
            distanceKm: 0, movingMs: 0, observedMs: 0, powerMs: 0,
            consumedWh: 0, recoveredWh: 0, topSpeed: 0, peakPower: 0,
            gapCount: 0, sampleCount: 0, firstBattery: null, lastBattery: null, points: [], events: [], accelerationCount: 0,
          }
          for (const point of this.candidate) this.append(cleanPoint(point))
          this.candidate = []
        }
      }
      return finished
    }
    if (this.previous && input.at - this.previous.at > MAX_SAMPLE_GAP_MS) this.stoppedSince = null
    this.append(cleanPoint(input))
    if (input.speed < 1) {
      this.stoppedSince ??= input.at
      if (input.at - this.stoppedSince >= AUTO_STOP_MS) return this.finish('stopped')
    } else this.stoppedSince = null
    return finished
  }

  private append(point: RidePoint) {
    const record = this.active!
    const motion = observeAcceleration(this.motion, point.at, point.speed, point.power)
    let lastEvent: RideEvent | undefined
    for (let i = (record.events?.length ?? 0) - 1; i >= 0 && !lastEvent; i--)
      if (record.events![i].type === 'acceleration') lastEvent = record.events![i]
    const mark = motion.started && (!lastEvent || point.at - lastEvent.at >= 5000)
    record.events ??= []
    if (mark) {
      record.events.push({ type: 'acceleration', at: point.at, speed: point.speed, accel: motion.accel })
      record.accelerationCount = record.events.filter(e => e.type === 'acceleration').length
    }
    const slip = this.traction.observe(point.at, point.speed, point.power)
    if (slip) {
      const event: RideEvent = { type: 'slip', at: point.at, speed: point.speed, accel: slip.accel, powerCut: false }
      record.events.push(event)
      record.slipCount = record.events.filter(e => e.type === 'slip').length
      this.openSlip = { event, source: slip }
    } else if (this.openSlip?.source.powerCut) {
      this.openSlip.event.powerCut = true
      this.openSlip = null
    }
    const previous = this.previous
    if (previous) {
      const dt = point.at - previous.at
      if (dt > 0 && dt <= MAX_SAMPLE_GAP_MS) {
        record.observedMs += dt
        record.distanceKm += ((previous.speed + point.speed) / 2) * dt / 3_600_000
        if (previous.speed >= 1 || point.speed >= 1) record.movingMs += dt
        if (previous.power !== null && point.power !== null) {
          record.powerMs += dt
          record.consumedWh += (Math.max(0, previous.power) + Math.max(0, point.power)) / 2 * dt / 3_600_000
          record.recoveredWh += (Math.max(0, -previous.power) + Math.max(0, -point.power)) / 2 * dt / 3_600_000
        }
      } else {
        point.gapBefore = true
        record.gapCount++
      }
    }
    record.endedAt = point.at
    record.topSpeed = Math.max(record.topSpeed, point.speed)
    record.peakPower = Math.max(record.peakPower, point.power ?? 0)
    if (point.battery !== null) {
      record.firstBattery ??= point.battery
      record.lastBattery = point.battery
    }
    const stored = record.points.at(-1)
    if (!stored || mark || slip || point.gapBefore || point.at - stored.at >= 1000)
      record.points.push(point)
    this.previous = point
    record.sampleCount = record.points.length
  }

  snapshot(): RideRecord | null {
    if (!this.active) return null
    const points = this.active.points.slice()
    if (this.previous && points.at(-1)?.at !== this.previous.at) points.push(this.previous)
    return { ...this.active, points, events: this.active.events?.slice(), sampleCount: points.length }
  }

  finish(reason: RideEndReason): RideRecord | null {
    const record = this.snapshot()
    this.active = null
    this.previous = null
    this.candidate = []
    this.stoppedSince = null
    this.motion = createAccelerationState()
    this.traction.reset()
    this.openSlip = null
    return record ? { ...record, reason } : null
  }
}

export function replayPoint(record: RideRecord, at: number): RidePoint | null {
  if (at < record.startedAt || at > record.endedAt || !record.points.length) return null
  let low = 0, high = record.points.length - 1
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (record.points[mid].at <= at) low = mid
    else high = mid - 1
  }
  const point = record.points[low]
  // Leave outages visibly blank rather than carrying speed across missing telemetry.
  return at >= point.at && at - point.at < MAX_SAMPLE_GAP_MS ? point : null
}

export function rideDuration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(seconds / 60)
  return `${Math.floor(minutes / 60) ? `${Math.floor(minutes / 60)}:` : ''}${String(minutes % 60).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
}

export function createPreviewRide(): RideRecord {
  const recorder = new RideRecorder()
  const startedAt = Date.now() - 94_000
  for (let i = 0; i <= 90; i++) {
    const phase = i % 30
    const speed = phase < 10 ? 4 + phase * 4.6 : phase < 20 ? 48 + Math.sin(i) * 2 : Math.max(0, 48 - (phase - 20) * 5)
    const power = phase < 10 ? 1500 + phase * 170 : phase < 20 ? 650 : -650
    recorder.ingest({ at: startedAt + i * 1000, vehicle: '示例车辆', speed, power, voltage: 62.4 - Math.max(0, power) / 1600, battery: 86 - Math.floor(i / 24), gear: speed > 35 ? '3' : '2' })
  }
  const record = recorder.finish('demo')!
  return { ...record, id: 'preview', reason: 'demo' }
}
