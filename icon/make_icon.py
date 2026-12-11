"""生成 App 图标：python3 make_icon.py && rsvg-convert -w 1024 -h 1024 icon.svg -o icon.png"""
import math

S = 1024
CX, CY, R = 512, 548, 318
START, SWEEP, LEVEL = 135.0, 270.0, 0.86


def pt(angle, radius):
    a = math.radians(angle)
    return CX + radius * math.cos(a), CY + radius * math.sin(a)


def arc(a0, a1, radius):
    x0, y0 = pt(a0, radius)
    x1, y1 = pt(a1, radius)
    large = 1 if (a1 - a0) % 360 > 180 else 0
    return f"M{x0:.1f},{y0:.1f} A{radius},{radius} 0 {large} 1 {x1:.1f},{y1:.1f}"


end = START + SWEEP
level = START + SWEEP * LEVEL

ticks = []
for i in range(41):
    a = START + SWEEP * i / 40
    major = i % 5 == 0
    hot = a <= level
    r0, r1 = (R - 62, R - 24) if major else (R - 44, R - 24)
    x0, y0 = pt(a, r0)
    x1, y1 = pt(a, r1)
    color = "#c8f26e" if hot else "#3a4231"
    width = 9 if major else 4
    opacity = 1 if hot else 0.9
    ticks.append(
        f'<line x1="{x0:.1f}" y1="{y0:.1f}" x2="{x1:.1f}" y2="{y1:.1f}" '
        f'stroke="{color}" stroke-width="{width}" stroke-linecap="round" opacity="{opacity}"/>'
    )

tx, ty = pt(level, R)

streaks = "".join(
    f'<line x1="{x0}" y1="{y}" x2="{x0 + w}" y2="{y}" stroke="#c8f26e" stroke-width="{sw}" '
    f'stroke-linecap="round" opacity="{op}"/>'
    for x0, y, w, sw, op in [
        (118, 842, 150, 6, 0.35),
        (88, 878, 230, 6, 0.55),
        (140, 914, 170, 6, 0.3),
        (756, 842, 150, 6, 0.35),
        (706, 878, 230, 6, 0.55),
        (714, 914, 170, 6, 0.3),
    ]
)

svg = f"""<svg xmlns="http://www.w3.org/2000/svg" width="{S}" height="{S}" viewBox="0 0 {S} {S}">
  <defs>
    <radialGradient id="bg" cx="50%" cy="46%" r="72%">
      <stop offset="0" stop-color="#25301b"/>
      <stop offset="0.55" stop-color="#141810"/>
      <stop offset="1" stop-color="#080907"/>
    </radialGradient>
    <linearGradient id="arc" x1="0" y1="1" x2="1" y2="0">
      <stop offset="0" stop-color="#6f9a2e"/>
      <stop offset="0.6" stop-color="#c8f26e"/>
      <stop offset="1" stop-color="#f2ffc4"/>
    </linearGradient>
    <linearGradient id="num" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#f4ffd6"/>
      <stop offset="1" stop-color="#b6e05a"/>
    </linearGradient>
    <filter id="glow" filterUnits="userSpaceOnUse" x="0" y="0" width="{S}" height="{S}">
      <feGaussianBlur stdDeviation="16" result="b"/>
      <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
    <filter id="soft" filterUnits="userSpaceOnUse" x="0" y="0" width="{S}" height="{S}">
      <feGaussianBlur stdDeviation="40"/>
    </filter>
  </defs>
  <rect width="{S}" height="{S}" fill="url(#bg)"/>
  <circle cx="{tx:.1f}" cy="{ty:.1f}" r="120" fill="#c8f26e" opacity="0.22" filter="url(#soft)"/>
  <path d="{arc(START, end, R)}" fill="none" stroke="#232a1c" stroke-width="34" stroke-linecap="round"/>
  <path d="{arc(START, level, R)}" fill="none" stroke="url(#arc)" stroke-width="34" stroke-linecap="round" filter="url(#glow)"/>
  {''.join(ticks)}
  <text x="{CX - 8}" y="{CY + 70}" text-anchor="middle" font-family="Avenir Next, Helvetica Neue" font-style="italic" font-weight="800" font-size="270" letter-spacing="-10" fill="url(#num)" filter="url(#glow)">99</text>
  <text x="{CX}" y="{CY + 136}" text-anchor="middle" font-family="Avenir Next, Helvetica Neue" font-weight="600" font-size="46" letter-spacing="10" fill="#8f9a80">KM/H</text>
  <circle cx="{tx:.1f}" cy="{ty:.1f}" r="22" fill="#f8ffe0" filter="url(#glow)"/>
  {streaks}
  <text x="{CX}" y="908" text-anchor="middle" font-family="Avenir Next, Helvetica Neue" font-weight="800" font-size="74" letter-spacing="4" fill="#e9f0de">FZ110<tspan fill="#c8f26e">.</tspan></text>
</svg>
"""

with open("icon.svg", "w") as f:
    f.write(svg)
print("icon.svg written")
