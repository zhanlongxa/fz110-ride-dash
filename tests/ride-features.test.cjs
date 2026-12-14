const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { runInNewContext } = require('node:vm')
const ts = require('typescript')
const vue = require('vue')

function load(name, modules = {}) {
  const source = readFileSync(join(__dirname, '../src/ride', name + '.ts'), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const context = { exports: {}, console, setTimeout, clearTimeout, require: name => {
    if (name === 'vue') return vue
    if (name in modules) return modules[name]
    if (name.startsWith('./')) return load(name.slice(2))
    throw new Error('Unexpected import: ' + name)
  } }
  runInNewContext(code, context)
  return context.exports
}
const history = load('history')
const { RideRecorder, replayPoint, AUTO_STOP_MS } = history
const point = (at, speed = 36, power = 1000, extra = {}) => ({ at: 1_000_000 + at, speed, power, voltage: 62, battery: 85, gear: '2', vehicle: 'FZ110-A', ...extra })
function start(recorder, speed = 36, power = 1000) {
  for (let at = 0; at <= 2000; at += 1000) recorder.ingest(point(at, speed, power))
  assert.ok(recorder.active)
}
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} ≈ ${expected}`)

test('persistent screen boost stays on at standstill and stops with unavailable telemetry or backgrounding', () => {
  const { screenNitro } = load('visuals')
  const parked = screenNitro(0, true, 'always', 0, 0, false)
  assert.ok(parked.always && parked.boost && parked.overload)
  assert.equal(parked.intensity, 1)
  for (const [speed, active] of [[null, true], [48, false], [NaN, true], [-1, true]]) {
    const inactive = screenNitro(speed, active, 'always', 1, 1, true)
    assert.equal(inactive.intensity, 0)
    assert.equal(inactive.boost, false)
    assert.equal(inactive.always, false)
  }
})

test('following telemetry and disabling screen effects do not create a persistent boost', () => {
  const { screenNitro } = load('visuals')
  const normal = screenNitro(48, true, 'auto', 0.8, 0.9, true)
  assert.ok(normal.boost && normal.overload)
  assert.equal(normal.always, false)
  assert.equal(normal.intensity, 0.9)
  assert.equal(screenNitro(48, true, 'auto', 0.8, 0, false).intensity, 0, 'acceleration alone is not a boost')
  assert.equal(screenNitro(0, true, 'auto', 1, 1, true).boost, false)
  const disabled = screenNitro(48, true, 'off', 1, 1, true)
  assert.equal(disabled.intensity, 0)
  assert.equal(disabled.boost, false)
})

test('screen boost preferences and non-finite animation input remain bounded', () => {
  const { loadNitroEffectMode, screenNitro } = load('visuals')
  for (const saved of [null, 'bad', 'auto']) assert.equal(loadNitroEffectMode(saved), 'auto')
  assert.equal(loadNitroEffectMode('always'), 'always')
  assert.equal(loadNitroEffectMode('off'), 'off')
  assert.equal(screenNitro(48, true, 'auto', Infinity, NaN, false).intensity, 0)
  assert.equal(screenNitro(48, true, 'auto', 6, 0.4, true).intensity, 0.4)
})

test('edge trails stay visible at low and cruising speeds without reporting nitro activation', () => {
  const { screenNitro } = load('visuals')
  for (const speed of [1, 12, 25, 40, 65]) {
    const cruise = screenNitro(speed, true, 'auto', 0, 0, false)
    assert.ok(cruise.edges > 0.5)
    assert.equal(cruise.intensity, 0)
    assert.equal(cruise.boost, false)
    assert.equal(cruise.overload, false)
    assert.equal(cruise.always, false)
  }
  for (const [speed, active, mode] of [[0, true, 'auto'], [null, true, 'always'], [20, false, 'auto'], [20, true, 'off']]) {
    assert.equal(screenNitro(speed, active, mode, 0, 0, false).edges, 0)
  }
  assert.equal(screenNitro(0, true, 'always', 0, 0, false).edges, 1)
})

test('recording needs sustained real movement and excludes demo data', () => {
  const recorder = new RideRecorder()
  for (let at = 0; at <= 10_000; at += 1000) recorder.ingest(point(at, 40, 1200, { demo: true }))
  assert.equal(recorder.active, null)
  recorder.ingest(point(11_000, .4))
  recorder.ingest(point(12_000, 20))
  recorder.ingest(point(12_500, 0))
  recorder.ingest(point(13_000, 20))
  assert.equal(recorder.active, null)
  recorder.ingest(point(14_500, 20))
  assert.ok(recorder.active)
  assert.equal(recorder.active.startedAt, point(13_000).at)
})

test('ride distance and positive/negative energy are integrated separately', () => {
  const recorder = new RideRecorder()
  start(recorder)
  for (let at = 3000; at <= 10_000; at += 1000) recorder.ingest(point(at))
  const record = recorder.finish('disconnected')
  near(record.distanceKm, .1)
  near(record.consumedWh, 1000 * 10 / 3600)
  near(record.recoveredWh, 0)
  assert.equal(record.movingMs, 10_000)
  assert.equal(record.reason, 'disconnected')
  assert.equal(recorder.active, null)
  assert.equal(recorder.finish('paused'), null, 'a ride cannot be saved twice')
  const regen = new RideRecorder()
  start(regen, 36, -500)
  near(regen.snapshot().recoveredWh, 500 * 2 / 3600)
  near(regen.snapshot().consumedWh, 0)
})

test('outages do not invent distance or energy and replay shows missing telemetry', () => {
  const recorder = new RideRecorder()
  start(recorder)
  recorder.ingest(point(20_000))
  recorder.ingest(point(21_000))
  const record = recorder.finish('paused')
  near(record.distanceKm, .03)
  near(record.consumedWh, 1000 * 3 / 3600)
  assert.equal(record.gapCount, 1)
  assert.equal(record.points.find(p => p.at === point(20_000).at).gapBefore, true)
  assert.equal(replayPoint(record, point(10_000).at), null)
  assert.equal(replayPoint(record, record.endedAt).speed, 36)
  assert.equal(replayPoint(record, record.startedAt - 1), null)
  assert.equal(replayPoint(record, record.endedAt + 1), null)
})

test('stopping for a traffic light keeps a ride, three continuous stationary minutes archive it', () => {
  const recorder = new RideRecorder()
  start(recorder)
  for (let at = 3000; at < 63_000; at += 1000) assert.equal(recorder.ingest(point(at, 0)), null)
  assert.ok(recorder.active)
  recorder.ingest(point(63_000, 10))
  for (let at = 64_000; at < 64_000 + AUTO_STOP_MS; at += 1000) assert.equal(recorder.ingest(point(at, 0)), null)
  const record = recorder.ingest(point(64_000 + AUTO_STOP_MS, 0))
  assert.equal(record.reason, 'stopped')
  assert.equal(recorder.active, null)
})

test('an outage while stopped does not count as continuous stationary time', () => {
  const recorder = new RideRecorder()
  start(recorder)
  recorder.ingest(point(3000, 0))
  assert.equal(recorder.ingest(point(3000 + AUTO_STOP_MS, 0)), null)
  assert.ok(recorder.active)
})

test('checkpoints are stable snapshots and invalid or out-of-order input is ignored', () => {
  const recorder = new RideRecorder()
  recorder.ingest(point(0))
  recorder.ingest(point(-1000))
  recorder.ingest(point(2000))
  assert.ok(recorder.active)
  const checkpoint = recorder.snapshot()
  const length = checkpoint.points.length
  const energy = checkpoint.consumedWh
  recorder.ingest(point(3000))
  recorder.ingest(point(2500, 250))
  recorder.ingest(point(4000, NaN))
  recorder.ingest(point(4000, 999))
  assert.equal(checkpoint.points.length, length)
  assert.equal(checkpoint.consumedWh, energy)
  assert.equal(recorder.active.topSpeed, 36)
  assert.equal(recorder.snapshot().endedAt, point(3000).at)
})

test('changing vehicles starts a separate recording without bridging measurements', () => {
  const recorder = new RideRecorder()
  start(recorder)
  const first = recorder.ingest(point(3000, 20, 500, { vehicle: 'FZ110-B' }))
  assert.equal(first.vehicle, 'FZ110-A')
  assert.equal(first.reason, 'disconnected')
  recorder.ingest(point(5000, 20, 500, { vehicle: 'FZ110-B' }))
  assert.equal(recorder.active.vehicle, 'FZ110-B')
  assert.equal(recorder.active.startedAt, point(3000).at)
  near(recorder.active.distanceKm, 20 * 2 / 3600)
})

test('preview is explicit simulated history and never uses the live recorder', () => {
  const preview = history.createPreviewRide()
  assert.equal(preview.id, 'preview')
  assert.equal(preview.reason, 'demo')
  assert.ok(preview.points.length > 80)
  assert.ok(preview.recoveredWh > 0)
  assert.ok(preview.distanceKm > 0)
})

test('cockpit requires sustained movement, stays locked on disconnect, and rearms after a stop', () => {
  const { createCockpitState, updateCockpit, unlockCockpit } = load('cockpit')
  const state = createCockpitState()
  updateCockpit(state, 5, true, true, 0)
  updateCockpit(state, 0, true, true, 1000)
  assert.equal(state.locked, false)
  updateCockpit(state, 5, true, true, 2000)
  updateCockpit(state, 6, true, true, 3500)
  assert.equal(state.locked, true)
  updateCockpit(state, null, false, true, 4000)
  assert.equal(state.locked, true)
  unlockCockpit(state)
  updateCockpit(state, 20, true, true, 5000)
  updateCockpit(state, 20, true, true, 8000)
  assert.equal(state.locked, false)
  updateCockpit(state, 0, true, true, 9000)
  updateCockpit(state, 0, true, true, 12_000)
  updateCockpit(state, 5, true, true, 13_000)
  updateCockpit(state, 5, true, true, 14_500)
  assert.equal(state.locked, true)
})

test('automatic cockpit can be disabled and stale samples cannot trigger it', () => {
  const { createCockpitState, updateCockpit } = load('cockpit')
  const state = createCockpitState()
  updateCockpit(state, 40, true, false, 0)
  updateCockpit(state, 40, true, false, 5000)
  updateCockpit(state, 40, true, true, 6000)
  updateCockpit(state, null, false, true, 7000)
  updateCockpit(state, 40, true, true, 8000)
  assert.equal(state.locked, false)
})

test('energy ribbon distinguishes drive, regen, deadband and unavailable power', () => {
  const { energyState } = load('energy')
  assert.equal(energyState(1600, true, '2').mode, 'drive')
  near(energyState(1600, true, '2').intensity, .4)
  assert.equal(energyState(-800, true, '3').mode, 'regen')
  assert.equal(energyState(-10, true, '3').mode, 'idle')
  assert.equal(energyState(5000, true, '1').intensity, 1)
  for (const power of [null, NaN, Infinity, 30000]) assert.equal(energyState(power, true, '2').mode, 'unknown')
  assert.equal(energyState(1600, false, '2').intensity, 0)
})

function controller(storage) {
  return load('useRideHistory', { './history': history, './historyStorage': { createRideStorage: () => storage } }).useRideHistory()
}
const tick = () => new Promise(resolve => setImmediate(resolve))
async function initialized(subject) {
  for (let i = 0; i < 20 && !subject.ready.value; i++) await tick()
  assert.equal(subject.ready.value, true)
}

test('archive serializes checkpoints before final save and restores interrupted rides once', async () => {
  let active, releaseCheckpoint
  const rides = new Map()
  const calls = []
  const storage = {
    list: async () => [...rides.values()].map(history.summarizeRide),
    recover: async () => active,
    get: async id => rides.get(id),
    checkpoint: async record => { calls.push('checkpoint'); await new Promise(resolve => { releaseCheckpoint = resolve }); active = record },
    save: async record => { calls.push('save'); rides.set(record.id, record); active = undefined },
    remove: async id => { rides.delete(id) },
  }
  const subject = controller(storage)
  await initialized(subject)
  start({ ingest: x => subject.ingest(x), get active() { return subject.recording.value } })
  await tick()
  const pending = subject.finish('navigation')
  assert.equal(rides.size, 0)
  releaseCheckpoint()
  await pending
  assert.deepEqual(calls, ['checkpoint', 'save'])
  assert.equal(active, undefined)
  assert.equal(rides.size, 1)
  const recorder = new RideRecorder()
  start(recorder)
  active = recorder.snapshot()
  const restored = controller(storage)
  await initialized(restored)
  assert.equal(active, undefined)
  assert.equal(restored.summaries.value[0].reason, 'recovered')
  const count = rides.size
  const reopened = controller(storage)
  await initialized(reopened)
  assert.equal(rides.size, count)
})

test('storage failure keeps an exportable in-memory ride and does not report durable saving', async () => {
  const fail = async () => { throw new Error('quota') }
  const subject = controller({ list: async () => [], recover: async () => undefined, checkpoint: fail, save: fail, get: fail, remove: fail })
  await initialized(subject)
  for (let at = 0; at <= 3000; at += 1000) subject.ingest(point(at))
  await subject.finish('disconnected')
  assert.equal(subject.saving.value, false)
  assert.match(subject.error.value, /暂存/)
  const id = subject.summaries.value[0].id
  const record = await subject.get(id)
  assert.equal(record.points.length, 4)
  assert.equal(record.reason, 'disconnected')
  await subject.remove(id)
  assert.equal(subject.summaries.value.length, 1, 'failed deletion must retain the ride')
})

const nitroLib = load('nitro')
const nitroTimes = new WeakMap()
function runNitro(state, mode, seconds, speedAt, extra = {}) {
  let reading
  for (let t = 0; t < seconds; t += 0.1) {
    const now = (nitroTimes.get(state) ?? 1_000_000) + 100
    nitroTimes.set(state, now)
    reading = nitroLib.stepNitro(state, { now, session: 'vehicle-A', speedUpdatedAt: now, speed: speedAt(t), power: null, factoryPercent: null, factoryBoost: null, factoryUpdatedAt: now, factoryVerified: false, ...extra }, mode, 0.1)
  }
  return reading
}

test('simulated nitro fires on hard acceleration, drains, and recharges', () => {
  const state = nitroLib.createNitroState()
  assert.equal(runNitro(state, 'sim', 2, () => 30).active, false)
  const burst = runNitro(state, 'sim', 2, t => 30 + t * 10)
  assert.equal(burst.source, 'sim')
  assert.ok(burst.active)
  assert.ok(burst.level < 100)
  const after = runNitro(state, 'sim', 2, () => 50)
  assert.equal(after.active, false)
  const drained = after.level
  const later = runNitro(state, 'sim', 8, () => 50)
  assert.ok(later.level > drained)
})

test('nitro ignores gentle acceleration and braking', () => {
  const state = nitroLib.createNitroState()
  assert.equal(runNitro(state, 'sim', 4, t => 20 + t * 2).active, false)
  assert.equal(runNitro(state, 'sim', 2, t => 50 - t * 10).active, false)
})

test('factory mode stays idle without fresh 0x5E instead of faking a boost', () => {
  const state = nitroLib.createNitroState()
  const idle = runNitro(state, 'auto', 2, t => 30 + t * 10)
  assert.equal(idle.source, 'none')
  assert.equal(idle.active, false)
  assert.equal(idle.intensity, 0)
})

test('nitro mode preference defaults to factory data and keeps explicit choices', () => {
  for (const v of [null, 'auto', 'factory-test', 'junk']) assert.equal(nitroLib.loadNitroMode(v), 'auto')
  assert.equal(nitroLib.loadNitroMode('sim'), 'sim')
  assert.equal(nitroLib.loadNitroMode('off'), 'off')
  assert.equal(runNitro(nitroLib.createNitroState(), 'off', 0.2, () => 40).enabled, false)
})

const factoryInput = (now, percent, extra = {}) => ({
  now, session: 'vehicle-A', speed: 35, speedUpdatedAt: now, power: 1200,
  factoryPercent: percent, factoryBoost: true, factoryUpdatedAt: now, factoryVerified: true, ...extra,
})

test('FZ110 0x5E: byte 1 = 0 means boosting, byte 0 is the tank level', () => {
  const state = nitroLib.createNitroState()
  const boosting = nitroLib.stepNitro(state, factoryInput(1000, 80), 'auto', .1)
  assert.equal(boosting.source, 'factory')
  assert.equal(boosting.active, true)
  assert.equal(boosting.level, 80)
  const standby = nitroLib.stepNitro(state, factoryInput(1100, 80, { factoryBoost: false }), 'auto', .1)
  assert.equal(standby.active, false)
  assert.equal(standby.ready, true)
  const empty = nitroLib.stepNitro(state, factoryInput(1200, 0), 'auto', .1)
  assert.equal(empty.active, false, 'throttle held with an empty tank is not a boost')
  assert.equal(empty.ready, false)
  assert.equal(nitroLib.stepNitro(state, factoryInput(1300, 60, { power: -500 }), 'auto', .1).active, false)
  assert.equal(nitroLib.stepNitro(state, factoryInput(1400, 60), 'sim', .1).source, 'sim')
  assert.equal(nitroLib.stepNitro(state, factoryInput(1500, 60, { factoryVerified: false }), 'auto', .1).source, 'none')
})

test('factory readings expire after 3 s and wait instead of simulating', () => {
  const state = nitroLib.createNitroState()
  nitroLib.stepNitro(state, factoryInput(1000, 90), 'auto', .1)
  const expired = nitroLib.stepNitro(state, factoryInput(5000, 89, { factoryUpdatedAt: 1500 }), 'auto', .1)
  assert.equal(expired.source, 'none')
  assert.equal(expired.active, false)
  assert.equal(expired.intensity, 0)
  assert.equal(nitroLib.hasFreshNitroData(2000, 4500), true)
  assert.equal(nitroLib.hasFreshNitroData(2000, 5000), false)
})

test('release fades smoothly to zero, while stale data and disabling extinguish immediately', () => {
  const state = nitroLib.createNitroState()
  runNitro(state, 'sim', 2, () => 20)
  const burst = runNitro(state, 'sim', 2, t => 20 + t * 9)
  assert.ok(burst.intensity > .4)
  let released = runNitro(state, 'sim', .1, () => 38, { power: -500 })
  assert.equal(released.phase, 'release')
  const original = released.intensity
  let previous = original
  for (let i = 0; i < 7; i++) {
    released = runNitro(state, 'sim', .1, () => 38, { power: -500 })
    assert.ok(released.intensity <= previous)
    previous = released.intensity
  }
  assert.equal(released.intensity, 0)
  assert.equal(released.phase, 'idle')
  runNitro(state, 'sim', 5, () => 20)
  runNitro(state, 'sim', 2, t => 20 + t * 9)
  const stale = runNitro(state, 'sim', .1, () => 38, { speedUpdatedAt: 0 })
  assert.equal(stale.intensity, 0)
  assert.equal(stale.level, null)
  assert.equal(runNitro(state, 'off', .1, () => 38).intensity, 0)
})

test('glow follows acceleration strength and riding style stays softer than showcase', () => {
  const mild = nitroLib.createNitroState(), hard = nitroLib.createNitroState()
  const a = runNitro(mild, 'sim', 2, t => 20 + t * 5)
  const b = runNitro(hard, 'sim', 2, t => 20 + t * 10)
  assert.ok(b.intensity > a.intensity)
  assert.ok(nitroLib.nitroVisual(b.intensity, 'ride').intensity < nitroLib.nitroVisual(b.intensity, 'show').intensity)
  assert.equal(nitroLib.nitroVisual(NaN, 'ride').intensity, 0)
})

test('animation ticks cannot fabricate acceleration from repeatedly reading one telemetry packet', () => {
  const state = nitroLib.createNitroState()
  runNitro(state, 'sim', 1, () => 20)
  const packet = nitroTimes.get(state)
  runNitro(state, 'sim', .1, () => 40, { speedUpdatedAt: packet + 100 })
  const held = runNitro(state, 'sim', 1.2, () => 40, { speedUpdatedAt: packet + 100 })
  assert.equal(held.active, false)
})

test('0x5E bytes decode to tank level and boost flag; invalid bytes stay null', () => {
  const idle = nitroLib.decodeNitroRegister(new Uint8Array([0x64, 0x01]))
  assert.equal(idle.raw, '64 01')
  assert.equal(idle.percent, 100)
  assert.equal(idle.boost, false)
  const burst = nitroLib.decodeNitroRegister(new Uint8Array([0x2b, 0x00]))
  assert.equal(burst.percent, 43)
  assert.equal(burst.boost, true)
  assert.equal(nitroLib.decodeNitroRegister(new Uint8Array([90])).raw, null)
  assert.equal(nitroLib.decodeNitroRegister(new Uint8Array([255, 2])).boost, null)
  assert.equal(nitroLib.decodeNitroRegister(new Uint8Array([255, 2])).percent, null)
})

test('strong acceleration is timestamped in history, retained as a sample, and excluded from summaries', () => {
  const recorder = new RideRecorder()
  for (let i = 0; i <= 50; i++) recorder.ingest(point(i * 200, 5 + Math.min(i, 25) * 1.6, 1500))
  const record = recorder.finish('manual')
  assert.equal(record.events.length, 1)
  assert.equal(record.accelerationCount, 1)
  assert.ok(record.points.some(p => p.at === record.events[0].at))
  const summary = history.summarizeRide(record)
  assert.equal(summary.accelerationCount, 1)
  assert.equal('events' in summary, false)
  assert.equal('points' in summary, false)
})

test('history does not mark a speed jump across an outage as strong acceleration', () => {
  const recorder = new RideRecorder()
  start(recorder, 10, 1200)
  recorder.ingest(point(20_000, 50, 1200))
  recorder.ingest(point(21_000, 50, 1200))
  const record = recorder.finish('manual')
  assert.equal(record.events.length, 0)
  const legacy = { ...record }
  delete legacy.events
  delete legacy.accelerationCount
  assert.equal(history.summarizeRide(legacy).accelerationCount, 0)
  assert.ok(replayPoint(legacy, legacy.endedAt))
})

test('event checkpoints are immutable and demo input cannot add events to a real ride', () => {
  const recorder = new RideRecorder()
  start(recorder, 10, 1200)
  const checkpoint = recorder.snapshot()
  for (let i = 1; i <= 10; i++) recorder.ingest(point(2000 + i * 200, 10 + i * 2, 1500))
  assert.ok(recorder.active.events.length > 0)
  assert.equal(checkpoint.events.length, 0)
  const count = recorder.active.events.length
  recorder.ingest(point(5000, 80, 5000, { demo: true }))
  assert.equal(recorder.active.events.length, count)
})

const tractionLib = load('traction')
test('slip detector flags implausible wheel spin-up and a following power cut', () => {
  const m = new tractionLib.TractionMonitor()
  let at = 0
  const feed = (speed, power) => m.observe((at += 200), speed, power)
  for (let i = 0; i < 5; i++) assert.equal(feed(30, 1200), null)
  const event = feed(30, 1300) ?? feed(37, 1500) ?? feed(45, 1600)
  assert.ok(event, 'a jump of ~15 km/h in 0.4 s is slip')
  assert.equal(event.powerCut, false)
  feed(40, 1700)
  feed(33, 500)
  assert.ok(event.powerCut)
  assert.equal(feed(50, 1500), null, 'cooldown suppresses duplicates')
})

test('slip detector ignores strong launches and hard braking', () => {
  const m = new tractionLib.TractionMonitor()
  let at = 0, speed = 0
  for (let i = 0; i < 20; i++) assert.equal(m.observe((at += 200), (speed += 2.6), 2500), null, '13 km/h/s launch')
  for (let i = 0; i < 10; i++) assert.equal(m.observe((at += 200), (speed = Math.max(0, speed - 6)), -600), null)
})

test('ride recorder stores slip events separately from acceleration markers', () => {
  const recorder = new RideRecorder()
  start(recorder, 30, 1000)
  let at = 2000
  for (const s of [30, 30, 38, 46, 40, 33, 33]) recorder.ingest(point((at += 200), s, s > 40 ? 1600 : 400))
  const record = recorder.finish('manual')
  const slips = record.events.filter(e => e.type === 'slip')
  assert.equal(slips.length, 1)
  assert.equal(history.summarizeRide(record).slipCount, 1)
})

const scanLib = load('../registerScan')
test('register snapshots diff only changed registers on the same board', () => {
  const a = { label: 'A', board: 1, takenAt: 0, values: { 0x10: '00 00', 0x11: '01 00', 0x12: null } }
  const b = { label: 'B', board: 1, takenAt: 1, values: { 0x10: '00 00', 0x11: '00 00', 0x12: '05 00' } }
  assert.deepEqual(JSON.parse(JSON.stringify(scanLib.diffSnapshots(a, b))), [{ reg: 0x11, a: '01 00', b: '00 00' }, { reg: 0x12, a: null, b: '05 00' }])
  assert.equal(scanLib.diffSnapshots(a, { ...b, board: 4 }).length, 0)
  assert.match(scanLib.snapshotCsv(a, b), /0x11,01 00,00 00,变化/)
})
