import type { ComponentProps } from 'react'
import './Button.css'

export function Button({ type = 'button', className = '', ...props }: ComponentProps<'button'>) {
  return <button type={type} className={`button ${className}`.trim()} {...props} />
}
