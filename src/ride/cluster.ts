import type { RideReadings } from './model'
import type { NitroReading } from './nitro'

export interface ClusterProps {
  speed: number | null
  readings: RideReadings
  powerFresh: boolean
  gear: string | null
  gearLabel: string
  shifting: boolean
  shift: number
  boost: boolean
  overload: boolean
  parked: boolean
  effectAlways: boolean
  overLimit: boolean
  nitro: NitroReading
  nitroLabel: string
  nitroCaption: string
  trip: number | null
  topSpeed: number | null
}
