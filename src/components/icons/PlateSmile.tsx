import { forwardRef } from 'react'
import type { LucideProps } from 'lucide-react'

/** Meals icon — a solid fork and knife on the 24px grid. Takes the same props
    as the Lucide icons; fills with the current colour. */
const PlateSmile = forwardRef<SVGSVGElement, LucideProps>(
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  ({ size = 24, color = 'currentColor', strokeWidth, absoluteStrokeWidth, className, ...rest }, ref) => (
    <svg ref={ref} xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24"
      fill={color} stroke="none"
      className={['lucide', className].filter(Boolean).join(' ')} aria-hidden="true" {...rest}>
      <path d="M4.5 2.75a.75.75 0 0 1 1.5 0V7h1V2.75a.75.75 0 0 1 1.5 0V7h1V2.75a.75.75 0 0 1 1.5 0V8a3 3 0 0 1-2 2.83v9.67a1.25 1.25 0 0 1-2.5 0v-9.67A3 3 0 0 1 4.5 8Z" />
      <path d="M19.5 2.9v17.6a1.25 1.25 0 0 1-2.5 0V15h-1.75a1 1 0 0 1-1-1V8.5c0-3.1 1.9-5.4 4.4-6.2a.65.65 0 0 1 .85.6Z" />
    </svg>
  ),
)
PlateSmile.displayName = 'PlateSmile'
export default PlateSmile
