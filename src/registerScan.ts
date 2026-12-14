// Read-only sweep (command 0x01) used to locate undocumented status registers by diffing two snapshots.
export const SCAN_BOARDS = [
  { id: 0x01, name: '仪表板 DIS 0x01' },
  { id: 0x04, name: '0x04（胎压所在板）' },
  { id: 0x20, name: '0x20（疑似控制器）' },
  { id: 0x22, name: '0x22（疑似电池 BMS）' },
] as const

export const SCAN_FIRST = 0x00
export const SCAN_LAST = 0xff
export const SCAN_TIMEOUT_MS = 350
// Boards that do not exist time out on every register; give up instead of waiting ~90 s.
export const SCAN_GIVE_UP_AFTER = 24

export interface RegisterSnapshot {
  label: string
  board: number
  takenAt: number
  values: Record<number, string | null>
}

export interface RegisterDiff {
  reg: number
  a: string | null
  b: string | null
}

export const hex = (n: number) => '0x' + n.toString(16).toUpperCase().padStart(2, '0')
export const bytesHex = (bytes: Uint8Array) =>
  Array.from(bytes, b => b.toString(16).toUpperCase().padStart(2, '0')).join(' ')

export function diffSnapshots(a: RegisterSnapshot, b: RegisterSnapshot): RegisterDiff[] {
  if (a.board !== b.board) return []
  const out: RegisterDiff[] = []
  for (let reg = SCAN_FIRST; reg <= SCAN_LAST; reg++) {
    const x = a.values[reg] ?? null
    const y = b.values[reg] ?? null
    if (x !== y) out.push({ reg, a: x, b: y })
  }
  return out
}

export function snapshotCsv(a: RegisterSnapshot | null, b: RegisterSnapshot | null) {
  const time = (s: RegisterSnapshot | null) => s ? new Date(s.takenAt).toLocaleString('zh-CN', { hour12: false }) : ''
  const rows = [
    `板,${hex((a ?? b)?.board ?? 0)}`,
    `快照A,${a?.label ?? ''},${time(a)}`,
    `快照B,${b?.label ?? ''},${time(b)}`,
    '寄存器,快照A,快照B,是否变化',
  ]
  for (let reg = SCAN_FIRST; reg <= SCAN_LAST; reg++) {
    const x = a?.values[reg] ?? null
    const y = b?.values[reg] ?? null
    if (x === null && y === null) continue
    rows.push(`${hex(reg)},${x ?? '无应答'},${y ?? '无应答'},${a && b && x !== y ? '变化' : ''}`)
  }
  return '\ufeff' + rows.join('\n')
}
