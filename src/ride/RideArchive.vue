<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import DashIcon from '../DashIcon.vue'
import { prepareDialog } from '../dialogs'
import { exportTextFile } from '../fileExport'
import { onAppActivityChange } from '../appLifecycle'
import EnergyRibbon from './EnergyRibbon.vue'
import { createPreviewRide, replayPoint, rideDuration, type RideRecord } from './history'
import type { useRideHistory } from './useRideHistory'

const props = defineProps<{ archive: ReturnType<typeof useRideHistory> }>()
const { summaries, current, recording, ready, error, saving } = props.archive
const dialog = ref<HTMLDialogElement | null>(null)
const selected = ref<RideRecord | null>(null)
const cursor = ref(0)
const playing = ref(false)
const rate = ref(1)
const loading = ref(false)
const exporting = ref(false)
const notice = ref('')
let frame = 0
let lastFrame = 0
let selection = 0

const duration = computed(() => selected.value ? (selected.value.endedAt - selected.value.startedAt) / 1000 : 0)
const point = computed(() => selected.value ? replayPoint(selected.value, selected.value.startedAt + cursor.value * 1000) : null)
const isPreview = computed(() => selected.value?.reason === 'demo')
const events = computed(() => (selected.value?.events ?? []).filter(e => e.type === 'acceleration'))
const slips = computed(() => (selected.value?.events ?? []).filter(e => e.type === 'slip'))
const eventX = (at: number) => selected.value ? Math.max(0, Math.min(640, (at - selected.value.startedAt) / Math.max(1, selected.value.endedAt - selected.value.startedAt) * 640)) : 0
function jumpEvent(at: number) {
  if (!selected.value) return
  pause()
  cursor.value = Math.max(0, Math.min(duration.value, (at - selected.value.startedAt) / 1000))
}
const date = (at: number) => new Date(at).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
const watts = (n: number | null | undefined) => n == null ? '—' : Math.round(n).toLocaleString()
const reason = (record: RideRecord) => ({
  recording: '记录中', stopped: '停车归档', disconnected: '断连归档', paused: '暂停归档',
  background: '后台前已保存', navigation: '切换前已保存', recovered: '已恢复上次行程', manual: '手动归档', demo: '示例回放',
})[record.reason]

function pause() {
  playing.value = false
  cancelAnimationFrame(frame)
  frame = 0
}
function tick(at: number) {
  if (!playing.value) return
  cursor.value = Math.min(duration.value, cursor.value + (at - lastFrame) / 1000 * rate.value)
  lastFrame = at
  if (cursor.value >= duration.value) pause()
  else frame = requestAnimationFrame(tick)
}
function play() {
  if (!selected.value) return
  if (playing.value) return pause()
  if (cursor.value >= duration.value) cursor.value = 0
  playing.value = true
  lastFrame = performance.now()
  frame = requestAnimationFrame(tick)
}
function seek(event: Event) {
  pause()
  cursor.value = Number((event.target as HTMLInputElement).value)
}
function close() {
  selection++
  loading.value = false
  pause()
  dialog.value?.close()
}
function open() {
  pause()
  notice.value = ''
  prepareDialog(dialog.value)
  if (!dialog.value?.open) dialog.value?.showModal()
}
async function select(id: string) {
  pause()
  const token = ++selection
  loading.value = true
  notice.value = ''
  try {
    const record = await props.archive.get(id)
    if (token !== selection) return
    if (record) { selected.value = record; cursor.value = 0 }
  } finally { if (token === selection) loading.value = false }
}
function preview() {
  selection++
  loading.value = false
  pause()
  selected.value = createPreviewRide()
  cursor.value = 0
  notice.value = ''
}
function back() {
  selection++
  loading.value = false
  pause()
  selected.value = null
  notice.value = ''
}
async function remove() {
  const record = selected.value
  if (!record || isPreview.value || !confirm('删除这次骑行及其回放数据？')) return
  await props.archive.remove(record.id)
  if (selected.value?.id === record.id && !summaries.value.some(r => r.id === record.id)) back()
}
async function exportRide() {
  const record = selected.value
  if (!record || exporting.value) return
  exporting.value = true
  notice.value = ''
  try {
    const rows = ['时间,经过秒数,车速km/h,功率W,电压V,电量%,档位,采样中断,强加速标记,疑似打滑']
    const eventTimes = new Set(record.events?.filter(e => e.type === 'acceleration').map(event => event.at) ?? [])
    const slipAt = new Map(record.events?.filter(e => e.type === 'slip').map(e => [e.at, e]) ?? [])
    for (const p of record.points) {
      const slip = slipAt.get(p.at)
      rows.push(`${new Date(p.at).toISOString()},${((p.at - record.startedAt) / 1000).toFixed(1)},${p.speed},${p.power ?? ''},${p.voltage ?? ''},${p.battery ?? ''},${p.gear ?? ''},${p.gapBefore ? '是' : ''},${eventTimes.has(p.at) ? '是' : ''},${slip ? slip.powerCut ? '是·动力收回' : '是' : ''}`)
    }
    await exportTextFile(`fz110-archive-${new Date(record.startedAt).toISOString().replace(/[:.]/g, '-')}.csv`, '\ufeff' + rows.join('\n'), 'text/csv;charset=utf-8')
  } catch { notice.value = '导出失败，请稍后重试。' }
  finally { exporting.value = false }
}

const paths = computed(() => {
  const record = selected.value
  if (!record) return []
  const span = Math.max(1, record.endedAt - record.startedAt)
  const maximum = Math.max(80, Math.ceil(record.topSpeed / 10) * 10)
  const stride = Math.max(1, Math.floor(record.points.length / 600))
  const result: string[] = []
  let path = ''
  const position = (p: typeof record.points[number]) => `${((p.at - record.startedAt) / span * 640).toFixed(1)},${(110 - p.speed / maximum * 100).toFixed(1)}`
  record.points.forEach((p, i) => {
    const previous = record.points[i - 1]
    if (p.gapBefore || (previous && p.at - previous.at > 3000)) {
      if (path) { path += ` L${position(previous)}`; result.push(path); path = '' }
    }
    if (!path) path = `M${position(p)}`
    else if (i % stride === 0 || i === record.points.length - 1) path += ` L${position(p)}`
  })
  if (path) result.push(path)
  return result
})
const removeActivityListener = onAppActivityChange(active => { if (!active) pause() })
onMounted(() => prepareDialog(dialog.value))
onBeforeUnmount(() => { selection++; pause(); removeActivityListener(); dialog.value?.close() })
defineExpose({ open, close })
</script>

<template>
  <dialog ref="dialog" class="app-dialog ride-archive" aria-labelledby="ride-archive-title" @close="pause" @cancel="pause">
    <header class="dialog-top">
      <div><div class="eyebrow">{{ selected ? 'RIDE REPLAY' : 'YOUR RIDING JOURNAL' }}</div><h2 id="ride-archive-title">{{ selected ? '行程回放' : '骑行档案' }}</h2></div>
      <button class="icon-button" aria-label="关闭骑行档案" @click="close"><DashIcon name="close" /></button>
    </header>
    <p v-if="error" class="archive-warning" role="status">{{ error }}</p>
    <p v-if="notice" class="archive-warning" role="status">{{ notice }}</p>
    <p v-if="loading" class="archive-loading" role="status">正在打开行程…</p>

    <template v-if="selected">
      <div class="replay-toolbar"><button class="text-button" @click="back">← 全部行程</button><span :class="{ 'preview-badge': isPreview }">{{ reason(selected) }} · {{ isPreview ? '不计入个人档案' : date(selected.startedAt) }}</span></div>
      <div class="replay-instrument">
        <div class="replay-badge"><span />{{ isPreview ? '示例回放 · 模拟数据' : '历史回放 · 非实时车速' }}</div>
        <div class="replay-speed"><strong>{{ point ? point.speed.toFixed(1) : '—' }}</strong><span>km/h</span></div>
        <p class="replay-signal">{{ point ? selected.vehicle : '这段时间没有收到车辆数据' }}</p>
        <EnergyRibbon :power="point?.power ?? null" :fresh="!!point" :gear="point?.gear ?? null" />
        <div class="replay-readings"><span>电量 <b>{{ point?.battery ?? '—' }}<small> %</small></b></span><span>电压 <b>{{ point?.voltage?.toFixed(1) ?? '—' }}<small> V</small></b></span><span>档位 <b>{{ point?.gear ?? '—' }}</b></span></div>
      </div>
      <div class="replay-chart">
        <div class="replay-chart-caption"><span>速度轨迹</span><span>{{ selected.gapCount ? `${selected.gapCount} 段数据中断` : '拖动时间轴查看当时的读数' }}</span></div>
        <svg viewBox="0 0 640 120" preserveAspectRatio="none" role="img" aria-label="本次行程速度曲线">
          <path d="M0 10H640 M0 60H640 M0 110H640" class="replay-grid" />
          <path v-for="(path, i) in paths" :key="i" :d="path" class="replay-trace" />
          <circle v-for="event in events" :key="event.at" :cx="eventX(event.at)" cy="116" r="3" class="replay-event-dot" />
          <rect v-for="slip in slips" :key="`slip-${slip.at}`" :x="eventX(slip.at) - 3" y="2" width="6" height="6" class="replay-slip-dot" />
          <line :x1="duration ? cursor / duration * 640 : 0" y1="0" :x2="duration ? cursor / duration * 640 : 0" y2="120" class="replay-cursor" />
        </svg>
        <input class="replay-scrubber" aria-label="回放时间轴" type="range" min="0" :max="duration" step="0.1" :value="cursor" @input="seek" />
        <div class="replay-time"><span>{{ rideDuration(cursor * 1000) }}</span><span>{{ rideDuration(duration * 1000) }}</span></div>
      </div>
      <div v-if="events.length" class="replay-events">
        <div><strong>强加速片段 · {{ events.length }}</strong><span>根据车速变化识别，点按跳转</span></div>
        <div class="replay-event-list"><button v-for="event in events" :key="event.at" :class="{ selected: Math.abs(cursor - (event.at - selected.startedAt) / 1000) < 1 }" @click="jumpEvent(event.at)"><DashIcon name="power" :size="12" />{{ rideDuration(event.at - selected.startedAt) }}<small>{{ event.speed.toFixed(0) }} km/h</small></button></div>
      </div>
      <div v-if="slips.length" class="replay-events replay-slips">
        <div><strong>疑似打滑 · {{ slips.length }}</strong><span>轮速突增推断，非车辆 TCS 信号</span></div>
        <div class="replay-event-list"><button v-for="slip in slips" :key="slip.at" :class="{ selected: Math.abs(cursor - (slip.at - selected.startedAt) / 1000) < 1 }" @click="jumpEvent(slip.at)"><DashIcon name="info" :size="12" />{{ rideDuration(slip.at - selected.startedAt) }}<small>{{ slip.speed.toFixed(0) }} km/h{{ slip.powerCut ? ' · 动力收回' : '' }}</small></button></div>
      </div>
      <div class="replay-controls">
        <button class="button replay-play" @click="play"><DashIcon :name="playing ? 'pause' : 'play'" :size="17" />{{ playing ? '暂停' : cursor >= duration ? '重新回放' : '开始回放' }}</button>
        <div class="segmented" aria-label="回放速度"><button v-for="n in [1, 2, 4]" :key="n" :class="{ active: rate === n }" :aria-pressed="rate === n" @click="rate = n">{{ n }}×</button></div>
      </div>
      <div class="archive-stats">
        <div><span>本次里程</span><strong>{{ selected.distanceKm.toFixed(2) }}<small> km</small></strong></div>
        <div><span>骑行时长</span><strong>{{ rideDuration(selected.movingMs) }}</strong></div>
        <div><span>最高车速</span><strong>{{ selected.topSpeed.toFixed(1) }}<small> km/h</small></strong></div>
        <div><span>消耗电能</span><strong>{{ selected.powerMs ? selected.consumedWh.toFixed(1) : '—' }}<small> Wh</small></strong></div>
        <div><span>回收电能</span><strong class="regen-text">{{ selected.powerMs ? selected.recoveredWh.toFixed(1) : '—' }}<small> Wh</small></strong></div>
        <div><span>峰值功率</span><strong>{{ watts(selected.peakPower) }}<small> W</small></strong></div>
      </div>
      <p class="archive-note">里程按已收到的车速估算，电能按有效功率估算；中断时段不补算。{{ selected.observedMs && selected.powerMs / selected.observedMs < .9 ? '这次功率数据不完整，电能统计仅覆盖部分时段。' : '' }}</p>
      <div v-if="!isPreview" class="archive-actions"><button class="button" :disabled="exporting" @click="exportRide"><DashIcon name="download" :size="16" />{{ exporting ? '正在导出…' : '导出行程 CSV' }}</button><button class="text-button archive-delete" :disabled="exporting" @click="remove">删除本次行程</button></div>
    </template>

    <template v-else>
      <div v-if="recording && current" class="archive-current"><span class="archive-record-dot" /><div><strong>本次骑行正在记录</strong><p>{{ current.distanceKm.toFixed(2) }} km · {{ rideDuration(current.endedAt - current.startedAt) }} · 停稳三分钟后自动归档</p></div></div>
      <div class="archive-list-heading"><span>{{ summaries.length }} 次骑行{{ saving ? ' · 保存中' : '' }}</span><button class="text-button" @click="preview">体验示例回放 <DashIcon name="play" :size="13" /></button></div>
      <div v-if="!ready" class="archive-empty">正在读取本地档案…</div>
      <div v-else-if="!summaries.length" class="archive-empty"><DashIcon name="route" :size="38" /><strong>下一次出发，就有故事可回看</strong><p>连接车辆并起步后自动记录。<br />断连、暂停或退到后台时，保存已收到的行程。</p><button class="button" @click="preview">先体验一段回放 <DashIcon name="arrow" :size="16" /></button></div>
      <div v-else class="archive-list">
        <button v-for="ride in summaries" :key="ride.id" class="archive-item" :disabled="loading" @click="select(ride.id)">
          <div class="archive-item-date"><span>{{ date(ride.startedAt) }}</span><small>{{ ride.vehicle }}</small></div>
          <div class="archive-item-distance"><strong>{{ ride.distanceKm.toFixed(2) }}</strong><small>km</small></div>
          <div class="archive-item-meta"><span>{{ rideDuration(ride.endedAt - ride.startedAt) }}</span><small>{{ ride.topSpeed.toFixed(1) }} km/h 极速</small></div>
          <DashIcon name="chevron" :size="17" />
        </button>
      </div>
      <p class="archive-note">档案仅保存在当前 App 或浏览器中。App 本地版和在线网页版各自保存；演示骑行不写入个人档案。</p>
    </template>
  </dialog>
</template>

<style src="./archive.css"></style>
