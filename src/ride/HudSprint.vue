<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { appActive } from '../appLifecycle'
import { createPulsePainter } from './pulseMotion'
import type { NitroStyle } from './nitro'

const props = defineProps<{
  speed: number | null
  intensity: number
  edgeLevel: number
  slowing: number
  boost: boolean
  overload: boolean
  shift: number
  tone: string
  session: number
  styleMode: NitroStyle
  always: boolean
}>()
const canvas = ref<HTMLCanvasElement | null>(null)
const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
let paint: ReturnType<typeof createPulsePainter> | null = null
let observer: ResizeObserver | null = null
let frame = 0
let previousAt = 0
let time = 0
let burst = 0
let brake = 0
let shift = 0
let color = props.tone.split(',').map(Number)

function draw(pace = 0) {
  paint?.(time, pace, burst, shift, brake, color.map(n => Math.round(n)).join(', '))
}
function stop() {
  cancelAnimationFrame(frame)
  frame = 0
  previousAt = 0
  burst = 0
  brake = 0
  shift = 0
  color = props.tone.split(',').map(Number)
  draw()
}
function render(at: number) {
  const dt = previousAt ? Math.min(0.05, (at - previousAt) / 1000) : 1 / 60
  previousAt = at
  const moving = (props.speed ?? 0) > 0.5
  const target = moving || props.always ? Math.max(props.edgeLevel, props.intensity * 0.66, props.overload ? 1 : props.boost ? 0.78 : 0) : 0
  const gain = props.styleMode === 'show' ? 1 : 0.65
  burst += (target * gain - burst) * (1 - Math.exp(-dt / 0.15))
  brake += ((moving ? props.slowing : 0) - brake) * (1 - Math.exp(-dt / 0.20))
  shift = Math.max(0, shift - dt / 0.80)
  const targetColor = props.tone.split(',').map(Number)
  color = color.map((n, i) => n + (targetColor[i] - n) * (1 - Math.exp(-dt / 0.18)))
  const pace = moving ? Math.min(1, (props.speed ?? 0) / 80) : 0
  time += dt * (0.45 + pace * 0.8 + burst)
  draw(pace)
  if (!moving && !props.always && burst < 0.01 && brake < 0.01 && shift <= 0) return stop()
  frame = requestAnimationFrame(render)
}
function sync() {
  if (motion.matches || !appActive.value || props.speed === null) return stop()
  if (!frame && paint && ((props.speed ?? 0) > 0.5 || props.always || shift > 0)) frame = requestAnimationFrame(render)
}
function resize() {
  const el = canvas.value
  const ctx = el?.getContext('2d')
  if (!el || !ctx || !el.clientWidth || !el.clientHeight) return
  const width = el.clientWidth
  const height = el.clientHeight
  const scale = Math.min(devicePixelRatio || 1, 1.5, 1440 / Math.max(width, height))
  el.width = Math.round(width * scale)
  el.height = Math.round(height * scale)
  ctx.setTransform(scale, 0, 0, scale, 0, 0)
  paint = createPulsePainter(ctx, width, height)
  draw()
  sync()
}
watch(() => props.shift, n => {
  if (n > 0 && props.speed !== null && appActive.value && !motion.matches) shift = 1
  sync()
})
watch(() => props.tone, () => {
  if (!frame) stop()
})
watch(() => props.session, stop)
watch([() => props.speed, () => props.always, appActive], sync)
onMounted(() => {
  const el = canvas.value
  if (!el) return
  observer = new ResizeObserver(resize)
  observer.observe(el)
  motion.addEventListener('change', sync)
  resize()
})
onBeforeUnmount(() => {
  observer?.disconnect()
  motion.removeEventListener('change', sync)
  stop()
})
</script>

<template>
  <canvas ref="canvas" class="pulse-motion" aria-hidden="true" />
</template>
