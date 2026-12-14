const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { runInNewContext } = require('node:vm')
const ts = require('typescript')
const vue = require('vue')
const sfc = require('@vue/compiler-sfc')

function compile(source) {
  return ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText
}

function rideModule(name) {
  const context = {
    exports: {},
    require: dependency => {
      if (dependency === 'vue') return vue
      if (dependency.startsWith('./')) return rideModule(dependency.slice(2))
      throw new Error('Unexpected module: ' + dependency)
    },
  }
  runInNewContext(compile(readFileSync(join(__dirname, '../src/ride', name + '.ts'), 'utf8')), context)
  return context.exports
}

const dashboardSource = readFileSync(join(__dirname, '../src/ride/RideDashboard.vue'), 'utf8')
const dashboardCode = compile(sfc.compileScript(sfc.parse(dashboardSource).descriptor, { id: 'dashboard-state-test' }).content)

function dashboard(storage = new Map()) {
  const cleanups = []
  const context = {
    exports: {}, Date, performance, console, setTimeout, clearTimeout,
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    require: dependency => {
      if (dependency === 'vue') return { ...vue, onMounted: () => {}, onBeforeUnmount: cleanup => cleanups.push(cleanup) }
      if (dependency.endsWith('.vue')) return { default: {} }
      if (dependency === '../dialogs') return { prepareDialog: () => {} }
      if (dependency === '../appLifecycle') return { appActive: vue.ref(true), onAppActivityChange: () => () => {} }
      if (dependency.startsWith('./')) return rideModule(dependency.slice(2))
      throw new Error('Unexpected module: ' + dependency)
    },
  }
  runInNewContext(dashboardCode, context)
  const at = Date.now()
  const props = vue.shallowReactive({
    readings: vue.reactive({ speed: 0, power: 0, gear: '3', battery: 80, voltage: 48, range: 50, nosPercent: null, nosBoost: null }),
    connection: vue.reactive({ connected: true, authenticated: true, serial: 'FZ110-test' }),
    running: true, updatedAt: at, powerUpdatedAt: at, nosUpdatedAt: 0, telemetrySession: 1,
    archive: { recording: vue.ref(false), count: vue.ref(0) },
    awake: false, tripKm: 0, topSpeed: 0, rideTime: '00:00', alertSpeed: 0, demo: false, slipAt: 0, slipCut: false,
  })
  const scope = vue.effectScope()
  const state = scope.run(() => context.exports.default.setup(props, { expose() {}, emit() {} }))
  return { state, props, storage, close() {
    for (const cleanup of cleanups) cleanup()
    scope.stop()
  } }
}

test('dashboard preserves an explicit simulation preference across reloads', () => {
  const storage = new Map([['fz110.ride.nitro', 'sim']])
  for (let reload = 0; reload < 2; reload++) {
    const subject = dashboard(storage)
    try {
      assert.equal(subject.state.nitroMode.value, 'sim')
      assert.equal(storage.get('fz110.ride.nitro'), 'sim')
    } finally { subject.close() }
  }
  const fresh = dashboard()
  try {
    assert.equal(fresh.state.nitroMode.value, 'auto')
    fresh.state.setNitroMode('sim')
    assert.equal(fresh.storage.get('fz110.ride.nitro'), 'sim')
    const reopened = dashboard(fresh.storage)
    try { assert.equal(reopened.state.nitroMode.value, 'sim') } finally { reopened.close() }
  } finally { fresh.close() }
})

test('the parking display preserves the actual gear and does not fabricate gear changes', async () => {
  const subject = dashboard(new Map([['fz110.ride.theme', 'hud']]))
  try {
    const { state, props } = subject
    state.now.value = Date.now() + 1500
    await vue.nextTick()
    assert.equal(state.hudParked.value, true)
    assert.equal(state.hudGear.value, '3')
    assert.equal(state.gearLabel.value, 'SPORT')
    assert.equal(state.gearShift.value, 0)
    props.readings.gear = 'A'
    await vue.nextTick()
    assert.equal(state.hudGear.value, 'A')
    assert.equal(state.gearLabel.value, '推行')
    props.readings.speed = 12
    props.updatedAt = Date.now() + 1500
    await vue.nextTick()
    assert.equal(state.hudParked.value, false)
    props.connection.connected = false
    await vue.nextTick()
    assert.equal(state.hudGear.value, null)
  } finally { subject.close() }
})

test('missing or expired factory nitro shows waiting state and recovers on new data', () => {
  const subject = dashboard()
  try {
    const { state, props } = subject
    props.readings.speed = 35
    state.tickNitro()
    assert.equal(state.nitro.value.source, 'none')
    assert.equal(state.nitro.value.level, null)
    assert.equal(state.nitroLabel.value, '原厂氮气')
    assert.equal(state.nitroCaption.value, '等待原厂数据')
    props.readings.nosPercent = 70
    props.readings.nosBoost = true
    props.nosUpdatedAt = Date.now()
    state.tickNitro()
    assert.equal(state.nitro.value.source, 'factory')
    assert.equal(state.nitro.value.level, 70)
    assert.equal(state.nitroCaption.value, 'BOOST')
    props.nosUpdatedAt = Date.now() - 4000
    state.tickNitro()
    assert.equal(state.nitro.value.level, null)
    assert.equal(state.nitroCaption.value, '等待原厂数据')
  } finally { subject.close() }
})
