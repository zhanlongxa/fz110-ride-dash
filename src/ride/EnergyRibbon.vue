<script setup lang="ts">
import { computed } from 'vue'
import { energyState } from './energy'

const props = defineProps<{ power: number | null; fresh: boolean; gear: string | null }>()
const state = computed(() => energyState(props.power, props.fresh, props.gear))
</script>

<template>
  <div
    class="energy-ribbon"
    :class="`energy-${state.mode}`"
    :style="{ '--energy-color': state.color, '--energy-level': state.intensity, '--energy-period': `${1.7 - state.intensity}s` }"
    :aria-label="`${state.label}${state.watts === null ? '' : `，${state.watts} 瓦`}`"
  >
    <div class="energy-caption"><span>{{ state.label }}</span><b>{{ state.watts === null ? '—' : Math.abs(state.watts).toLocaleString() }}<small> W</small></b></div>
    <div class="energy-lane" aria-hidden="true"><i class="energy-flow" /><i class="energy-center" /></div>
    <div class="energy-ends" aria-hidden="true"><span>REGEN</span><span>DRIVE</span></div>
  </div>
</template>

<style>
.energy-ribbon { width: 76%; max-width: 440px; min-width: 0; color: var(--energy-color); flex: none; }
.energy-caption, .energy-ends { display: flex; align-items: center; justify-content: space-between; }
.energy-caption { font-size: 10px; margin-bottom: 6px; }
.energy-caption b { font: 500 12px var(--mono, monospace); font-variant-numeric: tabular-nums; }
.energy-caption small { font-size: 8px; opacity: .65; }
.energy-lane { height: 5px; background: #94b6a318; border-radius: 6px; position: relative; overflow: hidden; }
.energy-flow { position: absolute; top: 0; bottom: 0; left: 50%; width: 50%; transform: scaleX(var(--energy-level)); transform-origin: left; background: var(--energy-color); box-shadow: 0 0 10px var(--energy-color); transition: transform .3s ease, background .3s; overflow: hidden; }
.energy-flow:after { content: ''; position: absolute; inset: 0; background: repeating-linear-gradient(100deg, transparent 0 12px, #ffffff85 13px 16px, transparent 17px 30px); animation: energy-travel var(--energy-period) linear infinite; }
.energy-regen .energy-flow { left: 0; transform-origin: right; }
.energy-regen .energy-flow:after { animation-direction: reverse; }
.energy-idle .energy-flow:after, .energy-unknown .energy-flow:after { animation: none; }
.energy-center { position: absolute; width: 2px; top: -1px; bottom: -1px; left: 50%; background: #b0c6b7; }
.energy-ends { margin-top: 4px; color: #70867a; font: 6px var(--mono, monospace); letter-spacing: 1px; }
@keyframes energy-travel { to { background-position: 30px 0; } }
@media (prefers-reduced-motion: reduce) { .energy-flow { transition: none; } .energy-flow:after { animation: none; } }
</style>
