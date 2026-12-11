import { Capacitor } from '@capacitor/core'
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'

let exportId = 0

export async function exportTextFile(
  filename: string,
  content: string,
  mimeType: string,
): Promise<'exported' | 'cancelled'> {
  if (Capacitor.isNativePlatform()) {
    const folder = `exports/${Date.now()}-${++exportId}`
    const safeName = filename.replace(/[\\/]/g, '_')
    try {
      const file = await Filesystem.writeFile({
        path: `${folder}/${safeName}`,
        directory: Directory.Cache,
        data: content,
        encoding: Encoding.UTF8,
        recursive: true,
      })
      try {
        await Share.share({
          title: filename,
          files: [file.uri],
          dialogTitle: '导出文件',
        })
        return 'exported'
      } catch (error) {
        if (
          /\b(cancelled|canceled|cancel)\b/i.test(
            (error as Error).message ?? '',
          )
        )
          return 'cancelled'
        throw error
      }
    } finally {
      // The share promise settles after the activity finishes or is cancelled.
      await Filesystem.rmdir({
        path: folder,
        directory: Directory.Cache,
        recursive: true,
      }).catch(() => {})
    }
  }

  const url = URL.createObjectURL(new Blob([content], { type: mimeType }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  try {
    anchor.click()
  } finally {
    anchor.remove()
    // Defer revocation so WebKit can start reading the download.
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return 'exported'
}
