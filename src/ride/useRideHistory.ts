import { computed, ref } from 'vue'
import { RideRecorder, summarizeRide, type RideEndReason, type RideInput, type RideRecord, type RideSummary } from './history'
import { createRideStorage } from './historyStorage'

export function useRideHistory() {
  const storage = createRideStorage()
  const recorder = new RideRecorder()
  const summaries = ref<RideSummary[]>([])
  const recording = ref(false)
  const current = ref<RideSummary | null>(null)
  const ready = ref(false)
  const error = ref('')
  const saving = ref(false)
  const memory = new Map<string, RideRecord>()
  let tail = Promise.resolve()
  let checkpointAt = 0
  let summaryAt = 0
  let tasks = 0

  function enqueue(task: () => Promise<void>) {
    tasks++
    saving.value = true
    tail = tail.then(task).then(() => { if (!memory.size) error.value = '' }).catch(() => {
      error.value = '本地存储暂不可用，当前行程暂存于本次打开的 App 中，请及时导出。'
    }).finally(() => { tasks--; saving.value = tasks > 0 })
    return tail
  }
  function publish(record: RideRecord) {
    const summary = summarizeRide(record)
    summaries.value = [summary, ...summaries.value.filter(r => r.id !== record.id)].sort((a, b) => b.startedAt - a.startedAt)
  }
  function save(record: RideRecord) {
    memory.set(record.id, record)
    publish(record)
    return enqueue(async () => {
      await storage.save(record)
      memory.delete(record.id)
    })
  }
  const initialized = (async () => {
    try {
      summaries.value = await storage.list()
      const interrupted = await storage.recover()
      if (interrupted) await save({ ...interrupted, reason: 'recovered' })
    } catch {
      error.value = '无法读取本地档案，新行程会暂存于本次打开的 App 中，请及时导出。'
    } finally { ready.value = true }
  })()

  function ingest(input: RideInput) {
    if (!ready.value || input.demo) return
    const completed = recorder.ingest(input)
    if (completed) void save(completed)
    recording.value = !!recorder.active
    if (input.at - summaryAt >= 1000 || !recorder.active) {
      current.value = recorder.active ? summarizeRide(recorder.active) : null
      summaryAt = input.at
    }
    if (recorder.active && input.at - checkpointAt >= 10_000) {
      const snapshot = recorder.snapshot()!
      checkpointAt = input.at
      void enqueue(() => storage.checkpoint(snapshot))
    }
  }
  function finish(reason: RideEndReason) {
    const record = recorder.finish(reason)
    recording.value = false
    current.value = null
    checkpointAt = 0
    summaryAt = 0
    if (record) void save(record)
    return tail
  }
  async function get(id: string) {
    await initialized
    if (memory.has(id)) return memory.get(id)!
    try {
      const record = await storage.get(id)
      if (!record) throw new Error('找不到这次行程')
      return record
    } catch {
      error.value = '暂时无法打开这次行程，请稍后重试。'
      return null
    }
  }
  async function remove(id: string) {
    await tail
    try {
      await storage.remove(id)
      memory.delete(id)
      summaries.value = summaries.value.filter(r => r.id !== id)
    } catch { error.value = '删除失败，行程仍保留在档案中。' }
  }
  return {
    summaries, current, recording, ready, error, saving,
    count: computed(() => summaries.value.length),
    ingest, finish, get, remove, flush: () => tail,
  }
}
