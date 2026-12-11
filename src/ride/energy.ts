export interface EnergyState {
  mode: 'unknown' | 'idle' | 'drive' | 'regen'
  watts: number | null
  intensity: number
  color: string
  label: string
}

// The ribbon shows relative load; it does not claim to show motor capacity.
export function energyState(power: number | null, fresh: boolean, gear: string | null): EnergyState {
  if (!fresh || power === null || !Number.isFinite(power) || Math.abs(power) > 20000)
    return { mode: 'unknown', watts: null, intensity: 0, color: '#60746b', label: '等待功率数据' }
  const mode = Math.abs(power) < 50 ? 'idle' : power < 0 ? 'regen' : 'drive'
  return {
    mode,
    watts: Math.round(power),
    intensity: mode === 'idle' ? 0 : Math.min(1, Math.abs(power) / 4000),
    color: mode === 'regen' ? '#68e7e0' : gear === '3' ? '#ffae66' : gear === '2' ? '#77cfff' : '#c6ff69',
    label: mode === 'regen' ? '能量回收' : mode === 'drive' ? '动力输出' : '低负载',
  }
}
