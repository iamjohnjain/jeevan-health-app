import { forwardRef } from 'react'
import type { LucideProps } from 'lucide-react'

/** Meals icon — fork + knife over a smiling plate line. Same 24px grid and
    2px round strokes as the Lucide icons, and the same props. */
const PlateSmile = forwardRef<SVGSVGElement, LucideProps>(
  ({ size = 24, color = 'currentColor', strokeWidth = 2, className, ...rest }, ref) => (
    <svg ref={ref} xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24"
      fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round"
      className={['lucide', className].filter(Boolean).join(' ')} aria-hidden="true" {...rest}>
      <path d="M6 3v3.5a2 2 0 0 0 4 0V3" />
      <path d="M8 3v12" />
      <path d="M16 15V3c-1.9 1.3-2.8 3.6-2.8 6.1 0 .9.6 1.4 1.4 1.4H16" />
      <path d="M4 17.5c1.9 2.2 4.8 3.5 8 3.5s6.1-1.3 8-3.5" />
    </svg>
  ),
)
PlateSmile.displayName = 'PlateSmile'
export default PlateSmile
