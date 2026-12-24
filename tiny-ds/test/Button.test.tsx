import { expect, it, vi } from 'vitest'
import { render, fireEvent } from '@testing-library/react'
import { Button } from '../src/components/Button/Button'

it('принимает нажатия только в активном состоянии', () => {
  const click = vi.fn()
  const view = render(<Button onClick={click}>Добавить</Button>)
  const button = view.getByRole('button', { name: 'Добавить' })
  expect(button.getAttribute('type')).toBe('button')
  fireEvent.click(button)
  expect(click).toHaveBeenCalledTimes(1)
  view.rerender(<Button disabled onClick={click}>Добавить</Button>)
  fireEvent.click(button)
  expect(click).toHaveBeenCalledTimes(1)
})
