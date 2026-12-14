export function createPulsePainter(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const center = width * 0.5
  const floor = height * (height > width ? 0.71 : 0.72)
  const unit = Math.min(width, height)
  const contours = new Path2D()
  for (const side of [-1, 1]) {
    for (let layer = 0; layer < 4; layer++) {
      const outer = center + side * width * (0.50 - layer * 0.026)
      const inner = center + side * width * (0.28 - layer * 0.018)
      const y = height * (0.18 + layer * 0.045)
      contours.moveTo(outer, y)
      contours.lineTo(inner + side * width * 0.06, y)
      contours.lineTo(inner, y + height * 0.11)
      contours.moveTo(outer, height * 0.80 - layer * 5)
      contours.lineTo(inner + side * width * 0.055, height * 0.73 - layer * 4)
      contours.lineTo(inner, height * 0.62 - layer * 3)
    }
  }
  const horizon = new Path2D()
  for (let i = 0; i < 8; i++) {
    const y = height * (0.80 + i * 0.022)
    horizon.moveTo(0, y)
    horizon.bezierCurveTo(width * 0.22, y - height * 0.055, width * 0.71, y - height * 0.055, width, y)
  }

  return (time: number, pace: number, burst: number, shift: number, brake: number, tone: string) => {
    ctx.clearRect(0, 0, width, height)
    ctx.globalCompositeOperation = 'source-over'
    ctx.strokeStyle = `rgba(${tone}, 0.14)`
    ctx.lineWidth = 1
    ctx.stroke(contours)
    ctx.strokeStyle = `rgba(${tone}, 0.065)`
    ctx.stroke(horizon)
    const glow = ctx.createRadialGradient(center, floor, 0, center, floor, width * 0.84)
    glow.addColorStop(0, `rgba(${tone}, ${0.13 + burst * 0.20})`)
    glow.addColorStop(0.43, `rgba(${tone}, 0.055)`)
    glow.addColorStop(1, `rgba(${tone}, 0)`)
    ctx.fillStyle = glow
    ctx.fillRect(0, 0, width, height)

    // Slow asymmetric ribbons provide depth. Boost stretches them into light.
    for (let layer = 0; layer < 3; layer++) {
      const phase = time * (0.31 + layer * 0.07) + layer * 1.8
      const y = floor + Math.sin(phase) * height * 0.034 + layer * height * 0.024
      const rise = height * (0.09 + burst * 0.085)
      const fill = ctx.createLinearGradient(0, y - rise, 0, y + height * 0.27)
      fill.addColorStop(0, `rgba(${tone}, ${0.13 + burst * 0.15})`)
      fill.addColorStop(0.22, `rgba(${tone}, 0.028)`)
      fill.addColorStop(1, `rgba(${tone}, 0)`)
      ctx.beginPath()
      ctx.moveTo(-width * 0.06, y + rise * 0.6)
      ctx.bezierCurveTo(width * 0.17, y - rise, width * 0.47, y + rise * 0.12, width * 0.65, y - rise * 0.35)
      ctx.bezierCurveTo(width * 0.79, y - rise * 0.7, width * 0.96, y + rise * 0.56, width * 1.06, y - rise * 0.4)
      ctx.lineTo(width * 1.06, height)
      ctx.lineTo(-width * 0.06, height)
      ctx.closePath()
      ctx.fillStyle = fill
      ctx.fill()
      ctx.strokeStyle = `rgba(${tone}, ${0.12 + burst * 0.24})`
      ctx.lineWidth = 0.7 + burst * 0.8
      ctx.stroke()
    }

    // Passing lights remain at the periphery of the central readout.
    ctx.globalCompositeOperation = 'lighter'
    const moving = Math.min(1, pace * 0.38 + burst)
    for (let i = 0; i < 70 && moving > 0.025; i++) {
      const side = i % 2 ? -1 : 1
      const progress = (time * (0.38 + pace + burst * 0.8) + i * 0.618) % 1
      const reach = progress ** 2.15
      const dy = Math.sin(i * 2.41) * height * 0.54
      const x = center + side * width * (0.30 + reach * 0.43)
      const y = height * 0.45 + dy * (0.28 + reach)
      const tailX = x - side * width * (0.018 + burst * 0.22) * reach
      const tailY = y - dy * reach * 0.30
      const alpha = Math.sin(progress * Math.PI) * moving * (0.25 + reach * 0.70)
      ctx.strokeStyle = `rgba(${tone}, ${alpha * 0.30})`
      ctx.lineWidth = 1 + reach * burst * 9
      ctx.beginPath()
      ctx.moveTo(tailX, tailY)
      ctx.lineTo(x, y)
      ctx.stroke()
      ctx.strokeStyle = `rgba(${tone}, ${alpha})`
      ctx.lineWidth = 0.6 + reach * burst * 2.4
      ctx.stroke()
      if (burst > 0.25) {
        ctx.strokeStyle = `rgba(230, 248, 255, ${alpha * burst * 0.65})`
        ctx.lineWidth = 0.5 + reach * burst * 0.7
        ctx.stroke()
      }
    }

    // Opposed plasma jets stay at the edges, leaving the instruments stable.
    if (burst > 0.015) {
      for (const side of [-1, 1]) {
        const x = center + side * width * 0.5
        const power = burst * (0.86 + Math.sin(time * 11 + side) * 0.1)
        const flare = ctx.createRadialGradient(x, height * 0.47, 0, x, height * 0.47, unit * 0.56)
        flare.addColorStop(0, `rgba(${tone}, ${power * 0.60})`)
        flare.addColorStop(0.29, `rgba(${tone}, ${power * 0.23})`)
        flare.addColorStop(1, `rgba(${tone}, 0)`)
        ctx.fillStyle = flare
        ctx.fillRect(0, 0, width, height)
        for (let band = 0; band < 3; band++) {
          const offset = (time * (1.4 + burst) + band * 0.33) % 1
          const near = center + side * width * (0.43 + offset * 0.19)
          const y = height * 0.15 + offset * height * 0.77
          ctx.strokeStyle = `rgba(${tone}, ${(1 - offset) * burst * 0.8})`
          ctx.lineWidth = 1.5 + offset * burst * 4
          ctx.beginPath()
          ctx.moveTo(near - side * width * 0.10, y - height * 0.18)
          ctx.lineTo(near, y)
          ctx.lineTo(near + side * width * 0.04, y + height * 0.24)
          ctx.stroke()
        }
      }
    }

    // A single diagonal curtain opens on every real gear transition.
    if (shift > 0.015) {
      const spread = 1 - shift
      const x = center + (spread - 0.4) * width * 1.3
      const sweep = ctx.createLinearGradient(x - unit * 0.8, 0, x + unit * 0.1, 0)
      sweep.addColorStop(0, `rgba(${tone}, 0)`)
      sweep.addColorStop(0.85, `rgba(${tone}, ${shift * 0.18})`)
      sweep.addColorStop(1, `rgba(${tone}, 0)`)
      ctx.save()
      ctx.transform(1, 0, -0.24, 1, height * 0.12, 0)
      ctx.fillStyle = sweep
      ctx.fillRect(0, 0, width + height, height)
      ctx.restore()
    }
    if (brake > 0.02) {
      const regen = ctx.createLinearGradient(0, height, 0, height * 0.51)
      regen.addColorStop(0, `rgba(73, 241, 191, ${brake * 0.16})`)
      regen.addColorStop(1, 'rgba(73, 241, 191, 0)')
      ctx.fillStyle = regen
      ctx.fillRect(0, floor, width, height - floor)
    }
    ctx.globalCompositeOperation = 'source-over'
  }
}
