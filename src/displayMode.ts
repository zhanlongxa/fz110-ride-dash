import { Capacitor } from '@capacitor/core'

declare const __WEB_BACKUP_URL__: string | undefined

// 在线网页版地址，构建时由环境变量 VITE_WEB_BACKUP_URL 注入；为空时 App 内不显示切换入口
export const WEB_BACKUP_URL =
  typeof __WEB_BACKUP_URL__ === 'string' ? __WEB_BACKUP_URL__ : ''

export function localAppUrl(platform = Capacitor.getPlatform()) {
  return platform === 'ios'
    ? 'capacitor://localhost/?view=ride'
    : 'https://localhost/?view=ride'
}

export function currentDisplayMode(
  protocol = location.protocol,
): 'native' | 'web' {
  return Capacitor.isNativePlatform() &&
    (protocol === 'capacitor:' || location.hostname === 'localhost')
    ? 'native'
    : 'web'
}

export async function checkWebBackup(
  fetcher: typeof fetch = fetch,
): Promise<void> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 4000)
  try {
    const response = await fetcher(
      `${WEB_BACKUP_URL}index.html?t=${Date.now()}`,
      {
        mode: 'no-cors',
        cache: 'no-store',
        signal: controller.signal,
      },
    )
    if (response.type !== 'opaque' && !response.ok)
      throw new Error('备用网页暂时不可用')
  } catch {
    throw new Error('暂时无法访问备用网页，已保留当前仪表。请检查网络后重试。')
  } finally {
    clearTimeout(timer)
  }
}
