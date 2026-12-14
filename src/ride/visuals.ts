export type NitroEffectMode = 'auto' | 'always' | 'off'

export function loadNitroEffectMode(saved: string | null): NitroEffectMode {
  return saved === 'always' || saved === 'off' ? saved : 'auto'
}

export function screenNitro(
  speed: number | null,
  active: boolean,
  mode: NitroEffectMode,
  acceleration: number,
  nitroIntensity: number,
  nitroBoost: boolean,
) {
  const available = active && speed !== null && Number.isFinite(speed) && speed >= 0
  const always = available && mode === 'always'
  const moving = available && speed > 0.5
  const clamp = (n: number) => Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0
  // 跟随模式只吃氮气强度，不用加速度冒充喷射，和车上 NOS 状态对齐。
  const intensity = always ? 1 : mode === 'auto' && moving ? clamp(nitroIntensity) : 0
  const boost = always || (mode === 'auto' && moving && nitroBoost)
  const edges = always ? 1 : mode === 'auto' && moving ? 0.65 : 0
  return { always, intensity, edges, boost, overload: boost && intensity >= 0.76 }
}
