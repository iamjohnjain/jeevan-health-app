import { useId } from 'react'

/** A GPS route drawn as a clean line (no map tiles): projected to fit the
    box, brand gradient, start and finish dots. */
export default function RouteTrace({ route, width = 120, height = 80, stroke = 3, animate = false }: {
  route: [number, number][]
  width?: number
  height?: number
  stroke?: number
  animate?: boolean
}) {
  const id = useId().replace(/:/g, '')
  if (route.length < 2) return null
  const lat0 = route.reduce((n, p) => n + p[0], 0) / route.length
  const kx = Math.cos((lat0 * Math.PI) / 180)
  const xs = route.map(p => p[1] * kx), ys = route.map(p => -p[0])
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys)
  const pad = stroke * 2 + 2
  const span = Math.max(maxX - minX, maxY - minY) || 1e-9
  const scale = Math.min((width - pad * 2) / ((maxX - minX) || span), (height - pad * 2) / ((maxY - minY) || span))
  const ox = (width - (maxX - minX) * scale) / 2, oy = (height - (maxY - minY) * scale) / 2
  const pts = xs.map((x, i) => [ox + (x - minX) * scale, oy + (ys[i] - minY) * scale] as const)
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('')
  const len = pts.reduce((n, p, i) => (i ? n + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0)
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" style={{ display: 'block' }}>
      <defs>
        <linearGradient id={`rt${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#FB8A4C" /><stop offset=".55" stopColor="#A66BF5" /><stop offset="1" stopColor="#5B7FFF" />
        </linearGradient>
      </defs>
      <path d={d} fill="none" stroke={`url(#rt${id})`} strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round"
        style={animate ? { strokeDasharray: len, strokeDashoffset: len, animation: 'rt-draw 1.6s cubic-bezier(.2,.8,.2,1) .2s forwards' } : undefined} />
      <circle cx={pts[0][0]} cy={pts[0][1]} r={stroke * 1.1} fill="#FB8A4C" />
      <circle cx={pts[pts.length - 1][0]} cy={pts[pts.length - 1][1]} r={stroke * 1.1} fill="#fff" stroke="#5B7FFF" strokeWidth={stroke * 0.7} />
      {animate && <style>{'@keyframes rt-draw{to{stroke-dashoffset:0}}@media (prefers-reduced-motion: reduce){path{animation:none!important;stroke-dashoffset:0!important}}'}</style>}
    </svg>
  )
}
