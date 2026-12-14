const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { runInNewContext } = require('node:vm')
const ts = require('typescript')
const vue = require('vue')

function load(name, modules = {}, globals = {}) {
  const source = readFileSync(join(__dirname, '../src', name + '.ts'), 'utf8')
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText
  const context = {
    exports: {}, EventTarget, Event, DOMException, ArrayBuffer, DataView, Uint8Array,
    Map, Set, Blob, URL, AbortController, console, setTimeout, clearTimeout,
    location: { protocol: 'capacitor:', hostname: 'localhost' },
    navigator: {}, document: { visibilityState: 'visible' },
    require: name => {
      if (name in modules) return modules[name]
      if (name === 'vue') return vue
      if (name === './protocol/vendor/constants') return load('protocol/vendor/constants').api
      if (name === '@capacitor/core') return { Capacitor: { isNativePlatform: () => true } }
      throw new Error('Unexpected import: ' + name)
    },
    ...globals,
  }
  runInNewContext(code, context)
  return { api: context.exports, context }
}

function bleSubject(client) {
  let resume
  const subject = load('nativeBle', {
    '@capacitor-community/bluetooth-le': { BleClient: client },
    './appLifecycle': {
      appActive: { value: true }, initializeAppLifecycle: async () => {},
      onAppActivityChange: fn => { resume = fn; return () => {} },
    },
  })
  return { ...subject, resume: value => resume(value) }
}

test('permission refusal keeps the adapter installed and recovers on foreground', async () => {
  let allowed = false, initializations = 0, subscriptions = 0
  const s = bleSubject({
    initialize: async () => { initializations++; if (!allowed) throw new Error('BLE permission denied') },
    startEnabledNotifications: async () => { subscriptions++ }, isEnabled: async () => true,
  })
  await s.api.installNativeBluetooth()
  assert.equal(s.api.nativeBluetoothState.status, 'denied')
  assert.equal(typeof s.context.navigator.bluetooth.requestDevice, 'function')
  allowed = true
  s.resume(true)
  await s.api.refreshNativeBluetooth()
  assert.equal(s.api.nativeBluetoothState.status, 'ready')
  assert.equal(initializations, 2)
  assert.equal(subscriptions, 1)
  await s.api.refreshNativeBluetooth()
  assert.equal(initializations, 2, 'do not replace the central manager of an active session')
})

test('initialization calls are coalesced and powered-off Bluetooth cannot start scanning', async () => {
  let initializations = 0, scans = 0
  const s = bleSubject({
    initialize: async () => { initializations++; await Promise.resolve() },
    startEnabledNotifications: async () => {}, isEnabled: async () => false,
    requestLEScan: async () => { scans++ },
  })
  await s.api.installNativeBluetooth()
  await Promise.all([s.api.refreshNativeBluetooth(), s.api.refreshNativeBluetooth()])
  await assert.rejects(s.context.navigator.bluetooth.requestDevice(), /蓝牙已关闭/)
  assert.equal(s.api.nativeBluetoothState.status, 'off')
  assert.equal(initializations, 1)
  assert.equal(scans, 0)
})

test('unsupported native devices get a native error state', async () => {
  const s = bleSubject({ initialize: async () => { throw new Error('BLE unsupported') } })
  await s.api.installNativeBluetooth()
  assert.equal(s.api.nativeBluetoothState.status, 'unsupported')
  assert.match(s.api.nativeBluetoothState.message, /模拟器/)
})

function awakeSubject(already = false, fail = false) {
  const calls = []
  const s = load('screenAwake', {
    '@capacitor-community/keep-awake': { KeepAwake: {
      isKeptAwake: async () => ({ isKeptAwake: already }),
      keepAwake: async () => { calls.push('keep'); if (fail) throw new Error('denied') },
      allowSleep: async () => { calls.push('sleep') },
    } },
  })
  return { ...s, calls }
}

test('releasing a nested lease preserves a manual keep-awake lease', async () => {
  const s = awakeSubject()
  const manual = await s.api.requestScreenAwake()
  const nested = await s.api.requestScreenAwake()
  await nested.release()
  assert.deepEqual(s.calls, ['keep'])
  assert.equal(manual.released, false)
  await Promise.all([manual.release(), manual.release()])
  assert.deepEqual(s.calls, ['keep', 'sleep'])
})

test('an existing native keep-awake setting is restored after the final lease', async () => {
  const s = awakeSubject(true)
  const lease = await s.api.requestScreenAwake()
  await lease.release()
  assert.deepEqual(s.calls, ['keep'])
})

test('failed native acquisition does not create a releaseable lease', async () => {
  const s = awakeSubject(false, true)
  await assert.rejects(s.api.requestScreenAwake(), /denied/)
  assert.deepEqual(s.calls, ['keep'])
})

function exportSubject(shareError = null, writeError = null) {
  const calls = []
  const s = load('fileExport', {
    '@capacitor/filesystem': { Directory: { Cache: 'CACHE' }, Encoding: { UTF8: 'utf8' }, Filesystem: {
      writeFile: async opts => { calls.push(['write', opts]); if (writeError) throw writeError; return { uri: 'file:///cache/export.csv' } },
      rmdir: async opts => { calls.push(['cleanup', opts]) },
    } },
    '@capacitor/share': { Share: { share: async opts => { calls.push(['share', opts]); if (shareError) throw shareError } } },
  })
  return { ...s, calls }
}

test('native CSV export writes UTF-8 with BOM then shares a file URI and cleans up', async () => {
  const s = exportSubject()
  assert.equal(await s.api.exportTextFile('骑行.csv', '\ufeff秒,车速\n0,25', 'text/csv'), 'exported')
  assert.deepEqual(s.calls.map(call => call[0]), ['write', 'share', 'cleanup'])
  assert.equal(s.calls[0][1].encoding, 'utf8')
  assert.equal(s.calls[0][1].directory, 'CACHE')
  assert.match(s.calls[0][1].data, /^\ufeff秒/)
  assert.equal(s.calls[1][1].files[0], 'file:///cache/export.csv')
})

test('cancelling the system share sheet is not reported as an export failure', async () => {
  const s = exportSubject(new Error('Share canceled'))
  assert.equal(await s.api.exportTextFile('log.txt', '连接记录', 'text/plain'), 'cancelled')
  assert.equal(s.calls.at(-1)[0], 'cleanup')
})

test('real share errors propagate and still remove the temporary export', async () => {
  const s = exportSubject(new Error('Error sharing item'))
  await assert.rejects(s.api.exportTextFile('log.txt', 'text', 'text/plain'), /Error sharing item/)
  assert.equal(s.calls.at(-1)[0], 'cleanup')
})

test('failed file writes never open the share sheet', async () => {
  const s = exportSubject(null, new Error('Disk full'))
  await assert.rejects(s.api.exportTextFile('log.txt', 'text', 'text/plain'), /Disk full/)
  assert.deepEqual(s.calls.map(call => call[0]), ['write', 'cleanup'])
})

test('legacy dialogs are upgraded once and native dialogs are untouched', () => {
  let upgrades = 0, classes = 0
  const { api } = load('dialogs', {
    'dialog-polyfill': { registerDialog: dialog => { upgrades++; dialog.showModal = () => {} } },
  })
  const legacy = { classList: { add: () => { classes++ } } }
  api.prepareDialog(legacy)
  api.prepareDialog(legacy)
  api.prepareDialog({ showModal() {} })
  api.prepareDialog(null)
  assert.equal(upgrades, 1)
  assert.equal(classes, 1)
})


test('ride speed is hidden on disconnect, pause or stale data', () => {
  const { api } = load('ride/model')
  assert.equal(api.hasFreshSpeed(true, true, 10000, 11000), true)
  assert.equal(api.hasFreshSpeed(false, true, 10000, 11000), false)
  assert.equal(api.hasFreshSpeed(true, false, 10000, 11000), false)
  assert.equal(api.hasFreshSpeed(true, true, 10000, 13000), false)
  assert.equal(api.hasFreshSpeed(true, true, 0, 100), false)
  assert.equal(api.hasFreshSpeed(true, true, 10300, 10000), true)
  assert.equal(api.hasFreshSpeed(true, true, 12000, 10000), false)
})

test('the speed strip handles empty, negative and out-of-scale speeds', () => {
  const { api } = load('ride/model')
  assert.equal(api.speedSegments(null), 0)
  assert.equal(api.speedSegments(-3), 0)
  assert.equal(api.speedSegments(60), 30)
  assert.equal(api.speedSegments(64), 32)
  assert.equal(api.speedSegments(160), 40)
})

test('the native app targets local content by default and the backup remains explicit', () => {
  const { api } = load('displayMode', { '@capacitor/core': { Capacitor: { isNativePlatform: () => true, getPlatform: () => 'ios' } } })
  assert.equal(api.localAppUrl(), 'capacitor://localhost/?view=ride')
  assert.equal(api.currentDisplayMode(), 'native')
  assert.equal(api.WEB_BACKUP_URL, '')
})

test('an offline backup check fails before changing the current display or connection', async () => {
  const { api } = load('displayMode')
  await assert.rejects(api.checkWebBackup(async () => { throw new Error('offline') }), /已保留当前仪表/)
  await assert.rejects(api.checkWebBackup(async () => ({ type: 'basic', ok: false })), /已保留当前仪表/)
  await api.checkWebBackup(async () => ({ type: 'opaque', ok: false }))
})

test('display switching waits for native BLE sessions to disconnect', async () => {
  const disconnected = []
  const s = bleSubject({
    initialize: async () => {}, startEnabledNotifications: async () => {}, isEnabled: async () => true,
    getConnectedDevices: async () => [{ deviceId: 'ride-1' }],
    disconnect: async id => { await Promise.resolve(); disconnected.push(id) },
  })
  await s.api.installNativeBluetooth()
  await s.api.disconnectNativeSessions()
  assert.deepEqual(disconnected, ['ride-1'])
})

test('rapid pause and restart never create overlapping register polling loops', async () => {
  const sfc = require('@vue/compiler-sfc')
  const source = readFileSync(join(__dirname, '../src/PlayerPanel.vue'), 'utf8')
  const script = sfc.compileScript(sfc.parse(source).descriptor, { id: 'poll-loop-test' }).content
  const code = ts.transpileModule(script, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText
  const cleanups = []
  const pending = []
  const awakeLeases = []
  const archivedSamples = []
  let concurrent = 0, maximum = 0, calls = 0
  const client = { readRegisterSoft: (module, register) => {
    if (register === 0x5e) return Promise.reject(new Error('register timeout'))
    calls++; concurrent++; maximum = Math.max(maximum, concurrent)
    return new Promise(resolve => pending.push(() => { concurrent--; resolve(new Uint8Array([0, 0])) }))
  } }
  const context = {
    exports: {}, console, Date, performance, setTimeout, Uint8Array,
    localStorage: { getItem: () => null, setItem: () => {} },
    require: name => {
      if (name === 'vue') return { ...vue, onMounted: () => {}, onBeforeUnmount: fn => cleanups.push(fn) }
      if (name.endsWith('.vue')) return { default: {} }
      if (name === './appLifecycle') return { appActive: { value: true }, onAppActivityChange: () => () => {} }
      if (name === './screenAwake') return { requestScreenAwake: async () => {
        const lease = Object.assign(new EventTarget(), { released: false, release: async () => { lease.released = true; lease.dispatchEvent(new Event('release')) } })
        awakeLeases.push(lease)
        return lease
      } }
      if (name === './fileExport') return { exportTextFile: async () => {} }
      if (name === './ride/nitro') return load('ride/nitro', { './acceleration': load('ride/acceleration').api }).api
      if (name === './ride/useRideHistory') return { useRideHistory: () => ({
        ingest: sample => archivedSamples.push(sample), finish: async () => {}, flush: async () => {},
      }) }
      if (name === './ride/model') return { RIDE_MAX_SPEED: 80 }
      if (name === './ride/traction') return load('ride/traction').api
      if (name === './registerScan') return load('registerScan').api
      throw new Error(name)
    },
  }
  runInNewContext(code, context)
  const props = vue.reactive({ client, active: true, busy: false, rideMode: false, connection: {} })
  const scope = vue.effectScope()
  const state = scope.run(() => context.exports.default.setup(props, { emit() {}, expose() {} }))
  const tick = () => new Promise(resolve => setImmediate(resolve))
  try {
    await state.start()
    await tick()
    assert.equal(calls, 1)
    state.apply('nos', new Uint8Array([90, 1]))
    assert.ok(state.nosUpdatedAt.value > 0)
    assert.equal(state.v.nosRaw, '5A 01')
    await state.readField({ key: 'nos', board: 1, reg: 0x5e, len: 2 }, state.loopGeneration)
    assert.equal(state.nosUpdatedAt.value, 0, 'a failed nitro read must invalidate its independent timestamp')
    assert.equal(state.v.nosRaw, null)
    state.stop()
    const restart = state.start()
    await tick()
    assert.equal(calls, 1, 'restart waits for the outstanding register response')
    pending.shift()()
    await tick()
    await restart
    assert.equal(archivedSamples.length, 0, 'a response from the paused polling generation must not enter a ride')
    assert.equal(calls, 2)
    assert.equal(maximum, 1)
    props.rideMode = true
    await tick()
    await state.toggleWake()
    const leaving = state.prepareNavigation()
    while (pending.length) pending.shift()()
    await leaving
    assert.ok(awakeLeases.length >= 2)
    assert.ok(awakeLeases.every(lease => lease.released))
    assert.equal(state.wakeOn.value, false)
    assert.equal(state.rideAwake.value, false)
  } finally {
    state.stop()
    while (pending.length) pending.shift()()
    await state.idle()
    for (const cleanup of cleanups) cleanup()
    scope.stop()
  }
})
