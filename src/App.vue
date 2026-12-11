<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { NinebotBleClient } from './protocol/vendor/client'
import {
  UUID_SERVICE_NINEBOT,
  UUID_SERVICE_NORDIC,
} from './protocol/vendor/constants'
import PlayerPanel from './PlayerPanel.vue'
import DashIcon from './DashIcon.vue'
import {
  isNativeApp,
  nativeBluetoothState,
  openNativeBluetoothSettings,
  refreshNativeBluetooth,
} from './nativeBle'
import { prepareDialog } from './dialogs'
import { exportTextFile } from './fileExport'
import {
  WEB_BACKUP_URL,
  checkWebBackup,
  currentDisplayMode,
  localAppUrl,
} from './displayMode'
import { disconnectNativeSessions } from './nativeBle'
import type { RideAction, RideConnection } from './ride/model'

interface LogLine {
  id: number
  text: string
  time: string
  level: 'info' | 'ok' | 'warn' | 'error'
}

const logs = ref<LogLine[]>([])
const rideMode = ref(
  new URLSearchParams(location.search).get('view') !== 'tools',
)
const switchingMode = ref(false)
const connectionMessage = ref('')
const rideError = ref('')
const displayMode = currentDisplayMode()
let logId = 0
function log(text: string, level: LogLine['level'] = 'info') {
  if (level === 'error') rideError.value = text
  logs.value.push({
    id: ++logId,
    text,
    level,
    time: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
  })
  if (logs.value.length > 400) logs.value.splice(0, logs.value.length - 400)
}

const client = new NinebotBleClient({
  onLog: (message: string) => log(message),
  onStatus: (message: string) => {
    connectionMessage.value = message
    log(message)
  },
  onDisconnected: () => {
    connected.value = false
    authenticated.value = false
  },
})

const connected = ref(false)
const authenticated = ref(false)
const serial = ref('')
const versionText = ref('未读')
const busy = ref(false)
const helpDialog = ref<HTMLDialogElement | null>(null)
const logFilter = ref('all')
const exportingLogs = ref(false)
const activity = ref<'connect' | 'pair' | null>(null)
const latestLogs = computed(() => logs.value.slice(-3).reverse())
const filteredLogs = computed(() =>
  [...logs.value]
    .reverse()
    .filter(
      (line) =>
        logFilter.value !== 'issues' ||
        line.level === 'warn' ||
        line.level === 'error',
    ),
)
const statusText = computed(() =>
  connected.value ? (authenticated.value ? '已连接' : '等待配对') : '未连接',
)
const statusClass = computed(() =>
  connected.value ? (authenticated.value ? 'online' : 'pending') : 'offline',
)
const canPair = computed(
  () =>
    connected.value &&
    serial.value.toUpperCase().startsWith('N9DP') &&
    !authenticated.value &&
    !busy.value,
)
const levelLabels = { info: '信息', ok: '成功', warn: '提示', error: '错误' }

onMounted(() => {
  prepareDialog(helpDialog.value)
})

function openHelp() {
  prepareDialog(helpDialog.value)
  helpDialog.value?.showModal()
}

async function retryBluetooth() {
  try {
    await refreshNativeBluetooth()
  } catch (error) {
    log((error as Error).message, 'warn')
  }
}

async function openBluetoothSettings() {
  try {
    await openNativeBluetoothSettings()
  } catch (error) {
    log(`无法打开设置：${(error as Error).message}`, 'error')
  }
}

async function exportLogs() {
  if (exportingLogs.value || busy.value || !logs.value.length) return
  exportingLogs.value = true
  try {
    const content = logs.value
      .map((line) => `[${line.time}] [${levelLabels[line.level]}] ${line.text}`)
      .join('\n')
    await exportTextFile(
      `fz110-log-${new Date().toISOString().slice(0, 10)}.txt`,
      content,
      'text/plain;charset=utf-8',
    )
  } catch (error) {
    log(`日志导出失败：${(error as Error).message}`, 'error')
  } finally {
    exportingLogs.value = false
  }
}

const player = ref<InstanceType<typeof PlayerPanel> | null>(null)
const playerReader = client as unknown as InstanceType<
  typeof PlayerPanel
>['$props']['client']
const tab = ref<'player' | 'debug'>(
  localStorage.getItem('fz110.tab') === 'debug' ? 'debug' : 'player',
)
function openRide() {
  if (!busy.value) {
    rideError.value = ''
    rideMode.value = true
  }
}

function switchTab(next: 'player' | 'debug') {
  if (next === 'debug') player.value?.stop()
  tab.value = next
  localStorage.setItem('fz110.tab', next)
}

const bluetoothOk = computed(
  () =>
    isNativeApp || (typeof navigator !== 'undefined' && !!navigator.bluetooth),
)

const rideConnection = computed<RideConnection>(() => ({
  connected: connected.value,
  authenticated: authenticated.value,
  busy: busy.value,
  activity: activity.value,
  available: bluetoothOk.value,
  serial: serial.value,
  message: switchingMode.value
    ? '正在打开所选展示版本…'
    : busy.value
      ? connectionMessage.value
      : rideError.value,
  nativeStatus: isNativeApp ? nativeBluetoothState.status : '',
  nativeMessage: isNativeApp ? nativeBluetoothState.message : '',
  nativeContainer: isNativeApp && WEB_BACKUP_URL !== '',
  displayMode,
  switchingMode: switchingMode.value,
}))

async function switchDisplayMode() {
  if (!isNativeApp || !WEB_BACKUP_URL || busy.value || switchingMode.value) return
  const target = displayMode === 'native' ? '在线网页版' : 'App 本地版'
  if (
    connected.value &&
    !confirm(`切换到${target}会断开车辆，切换后需要重新连接。继续吗？`)
  )
    return
  switchingMode.value = true
  rideError.value = ''
  try {
    if (displayMode === 'native') await checkWebBackup()
    await player.value?.prepareNavigation()
    disconnect()
    await disconnectNativeSessions()
    const url = displayMode === 'native' ? `${WEB_BACKUP_URL}?view=ride` : localAppUrl()
    location.assign(`${url}&switched=1`)
    setTimeout(() => (switchingMode.value = false), 12000)
  } catch (error) {
    log((error as Error).message, 'error')
    switchingMode.value = false
  }
}

function handleRideAction(action: RideAction) {
  if (action === 'help') return openHelp()
  if (action === 'settings') return void openBluetoothSettings()
  if (action === 'mode') return void switchDisplayMode()
  if (busy.value || switchingMode.value) return
  if (action === 'tools') {
    rideMode.value = false
    switchTab('player')
    return
  }
  if (action === 'connect') return void connect(false)
  if (action === 'pair') return void pair()
  if (action === 'disconnect') disconnect()
}

const DIS_VERSION_REGISTER = 0x1a

function secretKey(sn: string) {
  return `fz110.secret.${sn}`
}

function services() {
  return [UUID_SERVICE_NORDIC, UUID_SERVICE_NINEBOT]
}

const link = client as unknown as {
  device: unknown
  server: { connected: boolean } | null
  connect(
    name: string,
    device: unknown,
    options: RequestDeviceOptions | null,
  ): Promise<{ serial: string; savedKey: boolean }>
}

async function openLink(device: unknown, options: RequestDeviceOptions | null) {
  const identity = await link.connect('', device, options)
  connected.value = true
  authenticated.value = false
  versionText.value = '未读'
  serial.value = identity.serial || ''
  return identity
}

async function reconnect() {
  if (!link.device) throw new Error('没有可重连的设备，请重新点「连接 N9DP」')
  log('正在重新连接同一台车…')
  await new Promise((resolve) => setTimeout(resolve, 600))
  return openLink(link.device, null)
}

async function connect(anyDevice: boolean) {
  rideError.value = ''
  activity.value = 'connect'
  busy.value = true
  try {
    const options = anyDevice
      ? { acceptAllDevices: true, optionalServices: services() }
      : { filters: [{ namePrefix: 'N9DP' }], optionalServices: services() }
    const identity = await openLink(null, options)
    if (!serial.value.toUpperCase().startsWith('N9DP')) {
      log(
        `这台车的序列号是 ${serial.value}，不是 N9DP。本工具只适配 FZ110，已停止连接。`,
        'error',
      )
      return
    }
    log(`已连接 ${serial.value}`, 'ok')
    const saved = localStorage.getItem(secretKey(serial.value))
    if (identity.savedKey && saved) {
      log('这台浏览器存过密钥，尝试免按键登录…')
      try {
        await client.login(hexToBytes(saved))
        authenticated.value = true
        log('认证通过', 'ok')
        await readVersion()
        return
      } catch (error) {
        log(`免按键登录失败：${(error as Error).message}`, 'warn')
        localStorage.removeItem(secretKey(serial.value))
        log(
          '存的密钥和车上的对不上（九号 App 重新绑定过就会这样），已删除旧密钥',
          'warn',
        )
        await reconnect()
      }
    }
    log('请点「车上按键配对」，然后在车上按确认键', 'warn')
  } catch (error) {
    log((error as Error).message, 'error')
  } finally {
    busy.value = false
    activity.value = null
  }
}

async function pair() {
  rideError.value = ''
  activity.value = 'pair'
  busy.value = true
  try {
    if (!link.server?.connected) await reconnect()
    const secret = await client.pair()
    const hex = [...secret]
      .map((b: number) => b.toString(16).padStart(2, '0'))
      .join('')
    if (serial.value) localStorage.setItem(secretKey(serial.value), hex)
    authenticated.value = true
    log('配对成功，密钥已留在这台浏览器里', 'ok')
    await readVersion()
  } catch (error) {
    log((error as Error).message, 'error')
  } finally {
    busy.value = false
    activity.value = null
  }
}

async function readVersion() {
  const bytes = await client.readDisRegister(DIS_VERSION_REGISTER, 2)
  const word = bytes[0] | (bytes[1] << 8)
  versionText.value = `${formatVersion(word)}（0x${word.toString(16).padStart(4, '0')}）`
  log(`仪表版本 ${versionText.value}`, 'ok')
}

function formatVersion(word: number): string {
  return `${(word >> 8) & 0xf}.${(word >> 4) & 0xf}.${word & 0xf}`
}

function disconnect() {
  client.disconnect()
  connected.value = false
  authenticated.value = false
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i++)
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return out
}
</script>

<template>
  <div
    class="app-shell"
    :class="{ 'is-riding': rideMode }"
  >
    <aside class="sidebar">
      <a
        class="brand"
        href="#"
        aria-label="FZ110 仪表首页"
        @click.prevent="switchTab('player')"
      >
        <span class="brand-mark"
          ><svg viewBox="0 0 32 32" aria-hidden="true">
            <path
              d="M7 7h20l-4 6H13l-3 5h11l-4 6H2z"
              fill="currentColor"
            /></svg
        ></span>
        <span
          ><strong>FZ110<span class="brand-dot">.</span></strong
          ><small>RIDE. CONNECT. EXPLORE.</small></span
        >
      </a>
      <p class="nav-label">工作空间</p>
      <nav class="main-nav" aria-label="主导航">
        <button :disabled="busy" @click="openRide">
          <DashIcon name="gauge" />骑行仪表<DashIcon
            class="nav-arrow"
            name="chevron"
            :size="15"
          />
        </button>
        <button
          :class="{ selected: tab === 'player' }"
          :aria-current="tab === 'player' ? 'page' : undefined"
          @click="switchTab('player')"
        >
          <DashIcon name="dashboard" />实时仪表<DashIcon
            class="nav-arrow"
            name="chevron"
            :size="15"
          />
        </button>
        <button
          :class="{ selected: tab === 'debug' }"
          :aria-current="tab === 'debug' ? 'page' : undefined"
          @click="switchTab('debug')"
        >
          <DashIcon name="terminal" />运行日志<DashIcon
            class="nav-arrow"
            name="chevron"
            :size="15"
          />
        </button>
      </nav>
      <div class="sidebar-bottom">
        <div class="side-note">
          <span class="small-icon"><DashIcon name="bluetooth" /></span
          ><strong>让每一次骑行<br />都有迹可循。</strong>
          <p>连接车辆，探索你的骑行数据。</p>
          <button class="text-button" @click="openHelp">
            连接指南 <DashIcon name="arrow" :size="16" />
          </button>
        </div>
        <div class="sidebar-device">
          <span class="status-dot" :class="statusClass" />
          <div>
            <strong>FZ110 仪表工具</strong><small>Web Bluetooth · v1.0</small>
          </div>
          <DashIcon name="chip" :size="18" />
        </div>
      </div>
    </aside>

    <main class="workspace">
      <header class="topbar">
        <div class="breadcrumb">
          <span>工作空间</span><DashIcon name="chevron" :size="13" /><strong>{{
            tab === 'player' ? '实时仪表' : '运行日志'
          }}</strong>
        </div>
        <div class="topbar-right">
          <span class="local-badge"
            ><span class="status-dot online" />本地运行</span
          ><button
            class="icon-button"
            aria-label="查看连接指南"
            @click="openHelp"
          >
            <DashIcon name="help" :size="19" />
          </button>
        </div>
      </header>

      <div class="page-content">
        <div class="page-heading">
          <div>
            <div class="eyebrow">
              {{
                tab === 'player' ? 'YOUR RIDE, AT A GLANCE' : 'CONNECTION LOG'
              }}
            </div>
            <h1>
              {{ tab === 'player' ? '每一程，都看得见。' : '连接与读取记录。' }}
            </h1>
            <p>
              {{
                tab === 'player'
                  ? '实时掌握车辆状态，记录属于你的骑行表现。'
                  : '查看蓝牙连接、配对和数据读取的过程，排查连接问题。'
              }}
            </p>
          </div>
          <span class="connection-pill" :class="statusClass"
            ><span class="status-dot" :class="statusClass" />{{
              statusText
            }}</span
          >
        </div>

        <div v-if="!bluetoothOk" class="browser-notice" role="status">
          <DashIcon name="info" :size="19" />
          <p>
            当前浏览器不支持蓝牙连接。电脑请使用 Chrome / Edge，Android 使用
            Chrome，iPhone 使用 Bluefy。
          </p>
        </div>

        <div
          v-if="
            isNativeApp && nativeBluetoothState.status !== 'ready' && !connected
          "
          class="browser-notice native-bluetooth-notice"
          role="status"
        >
          <DashIcon name="bluetooth" :size="19" />
          <p>{{ nativeBluetoothState.message || '正在准备蓝牙连接…' }}</p>
          <div class="button-row">
            <button
              v-if="
                nativeBluetoothState.status === 'denied' ||
                nativeBluetoothState.status === 'off'
              "
              class="button small"
              :disabled="busy"
              @click="openBluetoothSettings"
            >
              打开系统设置
            </button>
            <button
              v-if="nativeBluetoothState.status !== 'unsupported'"
              class="button small"
              :disabled="busy || nativeBluetoothState.status === 'initializing'"
              @click="retryBluetooth"
            >
              {{
                nativeBluetoothState.status === 'initializing'
                  ? '正在检查…'
                  : '重新检查'
              }}
            </button>
          </div>
        </div>

        <section
          class="panel connection-panel"
          aria-labelledby="connection-heading"
        >
          <div class="connection-main">
            <div class="connection-intro">
              <span class="connection-icon"
                ><DashIcon name="bluetooth" :size="24"
              /></span>
              <div>
                <h2 id="connection-heading">
                  {{
                    authenticated
                      ? '车辆已就绪'
                      : connected
                        ? '只差一步，完成配对'
                        : '连接你的 FZ110'
                  }}
                </h2>
                <p>
                  {{
                    authenticated
                      ? '蓝牙连接正常，可以开始读取车辆数据。'
                      : connected
                        ? '点击按键配对，并在车上按下确认键。'
                        : '仪表通电后，通过蓝牙连接你的车辆。'
                  }}
                </p>
              </div>
            </div>
            <div class="connection-actions">
              <button
                class="button primary"
                :disabled="
                  busy ||
                  connected ||
                  !bluetoothOk ||
                  (isNativeApp &&
                    nativeBluetoothState.status === 'initializing')
                "
                @click="connect(false)"
              >
                <DashIcon name="bluetooth" :size="17" />{{
                  activity === 'connect'
                    ? '正在连接…'
                    : connected
                      ? '已连接车辆'
                      : '连接 N9DP'
                }}</button
              ><button class="button" :disabled="!canPair" @click="pair">
                {{
                  activity === 'pair'
                    ? '等待车上确认…'
                    : authenticated
                      ? '已完成配对'
                      : '按键配对'
                }}</button
              ><button
                v-if="connected"
                class="icon-button disconnect-button"
                :disabled="busy"
                aria-label="断开车辆连接"
                title="断开连接"
                @click="disconnect"
              >
                <DashIcon name="close" :size="18" />
              </button>
            </div>
          </div>
          <div class="connection-bottom">
            <ol class="connection-steps" aria-label="连接步骤">
              <li :class="{ complete: connected }">
                <span
                  ><DashIcon
                    v-if="connected"
                    name="check"
                    :size="12"
                  /><template v-else>1</template></span
                >连接车辆
              </li>
              <li
                :class="{
                  complete: authenticated,
                  current: connected && !authenticated,
                }"
              >
                <span
                  ><DashIcon
                    v-if="authenticated"
                    name="check"
                    :size="12"
                  /><template v-else>2</template></span
                >车上确认配对
              </li>
              <li :class="{ complete: authenticated }">
                <span
                  ><DashIcon
                    v-if="authenticated"
                    name="check"
                    :size="12"
                  /><template v-else>3</template></span
                >开始读取
              </li>
            </ol>
            <div class="device-meta">
              <span
                >序列号 <b>{{ serial || '—' }}</b></span
              ><span
                >仪表 <b>{{ versionText }}</b></span
              >
            </div>
          </div>
          <div v-if="tab === 'debug' && !connected" class="discovery-help">
            找不到车辆？<button
              class="text-button"
              :disabled="
                busy ||
                !bluetoothOk ||
                (isNativeApp && nativeBluetoothState.status === 'initializing')
              "
              @click="connect(true)"
            >
              显示全部蓝牙设备 <DashIcon name="arrow" :size="14" />
            </button>
          </div>
        </section>

        <div v-show="tab === 'player'">
          <PlayerPanel
            ref="player"
            :client="playerReader"
            :active="
              connected && authenticated && (rideMode || tab === 'player')
            "
            :ride-mode="rideMode"
            :connection="rideConnection"
            @ride-action="handleRideAction"
            :busy="busy"
            @log="(text, level) => log(text, level)"
          />
          <section class="panel recent-panel" aria-labelledby="recent-heading">
            <div class="section-heading">
              <h2 id="recent-heading">
                <DashIcon name="terminal" :size="18" />最近动态
              </h2>
              <button class="text-button muted" @click="switchTab('debug')">
                查看全部日志 <DashIcon name="arrow" :size="15" />
              </button>
            </div>
            <ol
              v-if="latestLogs.length"
              class="activity-list"
              aria-live="polite"
            >
              <li v-for="line in latestLogs" :key="line.id">
                <span class="activity-dot" :class="line.level" /><time>{{
                  line.time
                }}</time
                ><span :class="line.level">{{ line.text }}</span>
              </li>
            </ol>
            <p v-else class="empty-activity">
              <span
                class="status-dot offline"
              />还没有动态，连接车辆后将在这里显示。
            </p>
          </section>
        </div>

        <div v-show="tab === 'debug'" class="debug-content">
          <section class="panel log-panel" aria-labelledby="log-heading">
            <div class="section-heading">
              <h2 id="log-heading">
                <DashIcon name="terminal" :size="19" />运行日志
                <span class="count-label">{{ logs.length }}</span>
              </h2>
              <div class="log-actions">
                <div class="segmented small-segment" aria-label="日志筛选">
                  <button
                    :class="{ active: logFilter === 'all' }"
                    :aria-pressed="logFilter === 'all'"
                    @click="logFilter = 'all'"
                  >
                    全部</button
                  ><button
                    :class="{ active: logFilter === 'issues' }"
                    :aria-pressed="logFilter === 'issues'"
                    @click="logFilter = 'issues'"
                  >
                    仅异常
                  </button>
                </div>
                <button
                  class="icon-button"
                  :disabled="!logs.length || busy || exportingLogs"
                  aria-label="导出日志"
                  title="导出日志"
                  @click="exportLogs"
                >
                  <DashIcon name="download" :size="18" />
                </button>
              </div>
            </div>
            <ol v-if="filteredLogs.length" class="terminal-list">
              <li v-for="line in filteredLogs" :key="line.id">
                <time>{{ line.time }}</time><span
                  class="log-level"
                  :class="line.level"
                  >{{ levelLabels[line.level] }}</span
                ><span :class="line.level">{{ line.text }}</span>
              </li>
            </ol>
            <div v-else class="log-empty">
              <DashIcon name="terminal" :size="28" />
              <p>
                {{ logFilter === 'issues' ? '暂无异常日志' : '等待设备连接' }}
              </p>
              <small>{{
                logFilter === 'issues'
                  ? '连接与操作中的异常会显示在这里。'
                  : '蓝牙连接和读取记录会显示在这里。'
              }}</small>
            </div>
          </section>
        </div>

        <footer class="page-footer">
          <span
            ><DashIcon
              name="shield"
              :size="14"
            />数据与配对密钥仅保存在当前浏览器</span
          ><span>FZ110 DASHBOARD <i>·</i> 为骑行而生</span>
        </footer>
      </div>
    </main>

    <dialog
      ref="helpDialog"
      class="app-dialog"
      aria-labelledby="help-dialog-title"
    >
      <div class="dialog-top">
        <span class="connection-icon"
          ><DashIcon name="bluetooth" :size="25" /></span
        ><button
          class="icon-button"
          aria-label="关闭连接指南"
          @click="helpDialog?.close()"
        >
          <DashIcon name="close" />
        </button>
      </div>
      <div class="eyebrow">LET’S GET CONNECTED</div>
      <h2 id="help-dialog-title">三步，开始你的骑行记录。</h2>
      <ol class="guide-steps">
        <li>
          <span>1</span>
          <div>
            <strong>通电并连接车辆</strong>
            <p>
              保持车辆静止，点击「连接 N9DP」，在蓝牙列表中选择你的车辆序列号。
            </p>
          </div>
        </li>
        <li>
          <span>2</span>
          <div>
            <strong>在车上确认配对</strong>
            <p>
              点击「按键配对」，在 60
              秒内按下车辆确认键。这台浏览器会记住配对密钥。
            </p>
          </div>
        </li>
        <li>
          <span>3</span>
          <div>
            <strong>开启实时读取</strong>
            <p>配对成功后，点击「开始读取」，即可查看车速、功率及车辆数据。</p>
          </div>
        </li>
      </ol>
      <p class="footnote">
        {{
          isNativeApp
            ? '本应用通过原生蓝牙连接车辆，请在系统设置中允许蓝牙访问。'
            : '电脑使用 Chrome / Edge；Android 使用 Chrome；iPhone 使用 Bluefy。'
        }}仅适配九号 FZ110（序列号 N9DP 开头），只读取数据，不写入车辆。
      </p>
      <button class="button primary guide-done" @click="helpDialog?.close()">
        知道了 <DashIcon name="check" :size="17" />
      </button>
    </dialog>
  </div>
</template>
