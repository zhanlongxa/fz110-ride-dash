<script setup lang="ts">
import { computed } from 'vue'
import type { ClusterProps } from './cluster'
import { RIDE_MAX_SPEED, RIDE_HOT_SPEED } from './model'

const props = defineProps<ClusterProps>()
const value = (n: number | null, digits = 0) => n === null ? '—' : n.toFixed(digits)
const speedParts = computed(() => (props.speed?.toFixed(1) ?? '—').split('.'))
const speedLevel = computed(() => Math.min(1, Math.max(0, props.speed ?? 0) / RIDE_MAX_SPEED))
const power = computed(() => props.powerFresh ? props.readings.power : null)
const recovering = computed(() => power.value !== null && power.value < -35)
const powerLevel = computed(() => Math.min(1, Math.abs(power.value ?? 0) / 4000))
const charge = computed(() => props.speed === null || props.nitro.level === null ? null : Math.min(100, Math.max(0, props.nitro.level)))
const GEAR_COLORS: Record<string, string> = { P: '#bfe8ee', A: '#9ad0ff', '1': '#a9e875', '2': '#77dbff', '3': '#ff765f' }
const badge = computed(() => GEAR_COLORS[props.gear ?? ''] ?? '#9ca9bb')
const state = computed(() => {
  if (props.overLimit) return '已超过提醒车速'
  if (props.speed === null) return '等待读取车辆'
  if (props.parked) return props.gear === 'P' ? '驻车 P' : '停车画面'
  if (props.effectAlways) return '常开特效'
  if (props.overload) return '氮气过载'
  if (props.boost) return '氮气喷射'
  return '当前车速'
})

const SPEED_PIECES = 40
const marks = Array.from({ length: RIDE_MAX_SPEED / 10 + 1 }, (_, i) => i * 10)
// The scale climbs through the low-speed section and becomes horizontal above it.
function trackHeight(ratio: number) {
  return 89 - Math.min(1, Math.max(0, (ratio - 0.15) / 0.24)) * 42
}
const pieces = Array.from({ length: SPEED_PIECES }, (_, i) => {
  const left = i / SPEED_PIECES
  const right = (i + 0.87) / SPEED_PIECES
  const x = 16 + left * 968
  const endX = 16 + right * 968
  const y = trackHeight(left)
  const endY = trackHeight(right)
  return {
    index: i + 1,
    hot: left * RIDE_MAX_SPEED >= RIDE_HOT_SPEED,
    points: `${x},${y} ${endX},${endY} ${endX - 10},${endY + 34} ${x - 10},${y + 34}`,
  }
})
const scaleMarks = marks.map(speed => ({
  speed,
  x: 16 + speed / RIDE_MAX_SPEED * 968,
  y: trackHeight(speed / RIDE_MAX_SPEED),
}))
const powerTicks = Array.from({ length: 24 }, (_, i) => {
  const angle = (-218 + i * 256 / 23) * Math.PI / 180
  const inner = i < 12 ? 62 : 60
  return {
    index: i + 1,
    x1: 96 + Math.cos(angle) * inner,
    y1: 96 + Math.sin(angle) * inner,
    x2: 96 + Math.cos(angle) * 77,
    y2: 96 + Math.sin(angle) * 77,
  }
})
</script>

<template>
  <section class="moto-cluster" :class="{ 'moto-regen': recovering, 'moto-has-nitro': nitro.enabled }" :style="{ '--moto-gear': badge }" aria-label="Moto Sport 仪表">
    <div class="moto-main">
      <aside class="moto-battery" :class="{ low: speed !== null && (readings.battery ?? 100) < 20 }">
        <span>电量</span>
        <strong>{{ value(speed === null ? null : readings.battery) }}<small>%</small></strong>
        <div class="moto-battery-ladder" aria-hidden="true">
          <i v-for="i in 10" :key="i" :style="{ '--rung': i }" :class="{ lit: speed !== null && i <= Math.ceil((readings.battery ?? 0) / 10) }" />
        </div>
      </aside>

      <div class="moto-speed-stage">
        <span class="moto-state" :class="{ active: boost, warning: overLimit }">{{ state }}</span>
        <div class="moto-number" :class="{ empty: speed === null, parked }" :aria-label="parked ? 'P 停车画面' : '当前车速'">
          <strong>{{ parked ? 'P' : speedParts[0] }}</strong><span><b v-if="speed !== null && !parked">.{{ speedParts[1] }}</b><small>{{ parked ? `${speedParts.join('.')} km/h` : 'km/h' }}</small></span>
        </div>
      </div>

      <aside class="moto-gear">
        <span>当前档位</span>
        <div :key="shift" class="moto-gear-badge" :class="{ shifting, raw: (gear?.length ?? 0) > 1 }" role="status">
          <strong>{{ gear ?? '—' }}</strong>
        </div>
        <b>{{ gear === null || gearLabel === 'RAW' ? '—' : gearLabel }}</b>
      </aside>

      <div class="moto-power" :class="{ unknown: power === null }">
        <svg viewBox="0 0 192 175" aria-hidden="true">
          <line v-for="tick in powerTicks" :key="tick.index" :x1="tick.x1" :y1="tick.y1" :x2="tick.x2" :y2="tick.y2" :class="{ lit: tick.index <= Math.ceil(powerLevel * 24) }" />
        </svg>
        <div><span>{{ recovering ? '能量回收' : '实时功率' }}</span><strong>{{ value(power) }}</strong><small>W</small></div>
      </div>
    </div>

    <div class="moto-speed-band" role="meter" :aria-label="`速度带，满刻度 ${RIDE_MAX_SPEED} 公里每小时`" aria-valuemin="0" :aria-valuemax="RIDE_MAX_SPEED" :aria-valuenow="speed === null ? undefined : Math.min(RIDE_MAX_SPEED, Math.max(0, speed))" :aria-valuetext="speed === null ? '无实时车速' : `${speed.toFixed(1)} 公里每小时`">
      <svg viewBox="0 0 1000 143" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="moto-speed-color" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="1000" y2="0"><stop offset="0" stop-color="#5ecbff" /><stop offset=".64" stop-color="#c1f4ff" /><stop offset=".75" stop-color="#ffd079" /><stop offset="1" stop-color="#ff715b" /></linearGradient>
        </defs>
        <polygon v-for="piece in pieces" :key="piece.index" :points="piece.points" class="moto-speed-piece" :class="{ lit: piece.index <= Math.ceil(speedLevel * SPEED_PIECES), hot: piece.hot }" />
        <path class="moto-scale-line" d="M 10 83 H 159 L 394 41 H 987" />
        <g v-for="mark in scaleMarks" :key="mark.speed" :class="{ hot: mark.speed >= RIDE_HOT_SPEED }">
          <line :x1="mark.x" :x2="mark.x - 2" :y1="mark.y - 5" :y2="mark.y + 3" />
        </g>
      </svg>
      <div class="moto-scale-labels" aria-hidden="true">
        <span v-for="mark in scaleMarks" :key="mark.speed" :style="{ left: `${Math.min(97.8, Math.max(2.2, mark.x / 10))}%`, top: `${(mark.y - 18) / 143 * 100}%` }" :class="{ hot: mark.speed >= RIDE_HOT_SPEED }">{{ mark.speed }}</span>
      </div>
    </div>

    <div v-if="nitro.enabled" class="moto-nitro" :class="{ active: boost, overload }" :role="charge === null ? 'status' : 'meter'" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="charge === null ? undefined : Math.round(charge)" :aria-label="nitroLabel" :aria-valuetext="charge === null ? nitroCaption : `${Math.round(charge)}%，${nitroCaption}`">
      <span>{{ nitroLabel }}</span>
      <div class="moto-nitro-track" aria-hidden="true"><i :style="{ width: `${charge ?? 0}%` }" /></div>
      <b>{{ nitroCaption }}</b>
    </div>

    <dl class="moto-summary">
      <div><dt>本次里程</dt><dd>{{ value(trip, 2) }}<small>km</small></dd></div>
      <div><dt>预计续航</dt><dd>{{ value(speed === null ? null : readings.range, 1) }}<small>km</small></dd></div>
      <div><dt>本次极速</dt><dd>{{ value(topSpeed, 1) }}<small>km/h</small></dd></div>
      <div><dt>电池电压</dt><dd>{{ value(speed === null ? null : readings.voltage, 1) }}<small>V</small></dd></div>
    </dl>
  </section>
</template>

<style src="./moto.css"></style>
