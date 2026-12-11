import { Capacitor } from '@capacitor/core'
import { KeepAwake } from '@capacitor-community/keep-awake'

let nativeHolds = 0
let wasAlreadyAwake = false
let queue: Promise<unknown> = Promise.resolve()

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const next = queue.then(task, task)
  queue = next.catch(() => {})
  return next
}

// Each caller owns a lease. Releasing a nested lease must preserve a manual hold.
export async function requestScreenAwake(): Promise<WakeLockSentinel> {
  if (!Capacitor.isNativePlatform()) {
    if (!navigator.wakeLock) throw new Error('当前浏览器不支持屏幕常亮')
    return navigator.wakeLock.request('screen')
  }
  await enqueue(async () => {
    if (!nativeHolds) {
      wasAlreadyAwake = (await KeepAwake.isKeptAwake()).isKeptAwake
      await KeepAwake.keepAwake()
    }
    nativeHolds++
  })
  const sentinel: WakeLockSentinel = Object.assign(new EventTarget(), {
    released: false,
    type: 'screen' as const,
    onrelease: null,
    release: () =>
      enqueue(async () => {
        if (sentinel.released) return
        if (nativeHolds === 1 && !wasAlreadyAwake) await KeepAwake.allowSleep()
        nativeHolds--
        Object.assign(sentinel, { released: true })
        sentinel.dispatchEvent(new Event('release'))
      }),
  })
  return sentinel
}
