<script setup lang="ts">
import { computed } from 'vue'
import type { ClusterProps } from './cluster'

const props = defineProps<ClusterProps>()
const speedParts = computed(() => (props.speed?.toFixed(1) ?? '—').split('.'))
const power = computed(() => props.powerFresh ? props.readings.power : null)
const regen = computed(() => power.value !== null && power.value < -35)
const powerLevel = computed(() => Math.min(1, Math.abs(power.value ?? 0) / 4000))
const charge = computed(() => props.speed === null || props.nitro.level === null ? null : Math.min(100, Math.max(0, props.nitro.level)))
const status = computed(() => {
  if (props.overLimit) return '已超过提醒车速'
  if (props.speed === null) return '等待读取车辆'
  if (props.parked) return props.gear === 'P' ? '驻车 P' : '停车画面'
  if (props.effectAlways) return '常开特效'
  if (props.overload) return '氮气过载'
  if (props.boost) return '氮气喷射'
  return '当前车速'
})
const value = (n: number | null, digits = 0) => n === null ? '—' : n.toFixed(digits)
</script>

<template>
  <section class="pulse-cluster" :class="{ 'pulse-regen': regen }" aria-label="脉冲仪表">
    <div class="pulse-hero">
      <aside class="pulse-battery" :class="{ low: speed !== null && (readings.battery ?? 100) < 20 }">
        <span>剩余电量</span>
        <strong>{{ value(speed === null ? null : readings.battery) }}<small>%</small></strong>
        <div class="pulse-battery-cells" aria-hidden="true">
          <i v-for="i in 12" :key="i" :class="{ lit: speed !== null && i <= Math.ceil((readings.battery ?? 0) * 0.12) }" />
        </div>
        <span>电池电压</span>
        <b>{{ value(speed === null ? null : readings.voltage, 1) }}<small>V</small></b>
      </aside>

      <div class="pulse-speed-stage">
        <div class="pulse-speed-halo" aria-hidden="true"><i /><i /></div>
        <div class="pulse-speed-content">
          <span class="pulse-status" :class="{ active: boost, warning: overLimit }">{{ status }}</span>
          <div class="pulse-number" :class="{ empty: speed === null, parked }" :aria-label="parked ? 'P 停车画面' : '当前车速'">
            <strong>{{ parked ? 'P' : speedParts[0] }}</strong><small v-if="speed !== null && !parked">.{{ speedParts[1] }}</small>
          </div>
          <span class="pulse-unit">{{ parked ? `${speedParts.join('.')} km/h` : 'km/h' }}</span>
        </div>
        <div v-if="shifting && gear !== null" :key="shift" class="pulse-shift" role="status" aria-label="档位已切换">
          <div v-if="gear.length === 1" class="pulse-shift-echo" aria-hidden="true">{{ gear }}</div>
          <strong :class="{ raw: gear.length > 1 }">{{ gear }}</strong>
          <span>{{ gearLabel === 'RAW' ? '档位已切换' : gearLabel }}</span>
          <small>{{ speedParts.join('.') }} km/h</small>
        </div>
      </div>

      <aside class="pulse-gear">
        <span>当前档位</span>
        <strong :class="{ raw: (gear?.length ?? 0) > 1 }">{{ gear ?? '—' }}</strong>
        <b>{{ gear === null || gearLabel === 'RAW' ? '—' : gearLabel }}</b>
        <div v-if="nitro.enabled" class="pulse-charge" :role="charge === null ? 'status' : 'meter'" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="charge === null ? undefined : Math.round(charge)" :aria-label="nitroLabel" :aria-valuetext="charge === null ? nitroCaption : `${Math.round(charge)}%，${nitroCaption}`">
          <span>{{ nitroLabel }}</span>
          <i aria-hidden="true"><b :style="{ width: `${charge ?? 0}%` }" /></i>
          <small>{{ nitroCaption }}</small>
        </div>
      </aside>
    </div>

    <div class="pulse-power" :class="{ 'pulse-power-unknown': power === null }">
      <div class="pulse-power-caption">
        <span>{{ regen ? '能量回收' : '实时功率' }}</span>
        <strong>{{ value(power) }}<small>W</small></strong>
        <span v-if="overload && !overLimit" class="pulse-power-boost">{{ effectAlways ? '常开 · 氮气特效' : nitro.source === 'factory' ? '氮气过载' : '模拟 · 氮气过载' }}</span>
      </div>
      <div class="pulse-power-track" aria-hidden="true">
        <i v-for="i in 36" :key="i" :class="{ lit: i <= Math.ceil(powerLevel * 36) }" />
        <div class="pulse-power-light" :style="{ width: `${powerLevel * 100}%` }" />
      </div>
    </div>

    <dl class="pulse-summary">
      <div><dt>本次里程</dt><dd>{{ value(trip, 2) }}<small>km</small></dd></div>
      <div><dt>预计续航</dt><dd>{{ value(speed === null ? null : readings.range, 1) }}<small>km</small></dd></div>
      <div><dt>本次极速</dt><dd>{{ value(topSpeed, 1) }}<small>km/h</small></dd></div>
    </dl>
  </section>
</template>

<style src="./pulse.css"></style>
