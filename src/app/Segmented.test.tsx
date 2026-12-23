import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { Segmented, type SegmentedOption } from './Segmented'

type Size = 'small' | 'medium' | 'large'

const OPTIONS: SegmentedOption<Size>[] = [
  { value: 'small', label: 'Small' },
  { value: 'medium', label: 'Medium' },
  { value: 'large', label: 'Large' },
]

function Harness({ onChange }: { onChange?: (v: Size) => void }) {
  const [value, setValue] = useState<Size>('small')
  return (
    <Segmented
      label="Size"
      value={value}
      options={OPTIONS}
      onChange={(next) => {
        setValue(next)
        onChange?.(next)
      }}
    />
  )
}

const segment = (name: string) => screen.getByRole('radio', { name })

describe('Segmented', () => {
  it('is a radiogroup that checks the selected radio, which is its one stop in the tab order', () => {
    render(<Harness />)
    expect(screen.getByRole('radiogroup', { name: 'Size' })).toBeInTheDocument()
    expect(segment('Small')).toHaveAttribute('aria-checked', 'true')
    expect(segment('Medium')).toHaveAttribute('aria-checked', 'false')
    expect(screen.getAllByRole('radio').map((r) => r.tabIndex)).toEqual([0, -1, -1])
  })

  it('checks with a click, and does not report a click on the checked radio', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    fireEvent.click(segment('Small'))
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.click(segment('Medium'))
    fireEvent.click(segment('Medium'))
    expect(onChange.mock.calls).toEqual([['medium']])
    expect(segment('Medium')).toHaveAttribute('aria-checked', 'true')
  })

  it('moves focus and selection with the arrow keys, Home and End, and wraps', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    segment('Small').focus()
    const press = (from: string, key: string, to: string) => {
      fireEvent.keyDown(segment(from), { key })
      expect(segment(to), key).toHaveFocus()
      expect(segment(to), key).toHaveAttribute('aria-checked', 'true')
    }
    press('Small', 'ArrowRight', 'Medium')
    press('Medium', 'ArrowLeft', 'Small')
    press('Small', 'ArrowLeft', 'Large')
    press('Large', 'ArrowRight', 'Small')
    press('Small', 'End', 'Large')
    press('Large', 'Home', 'Small')
    press('Small', 'ArrowDown', 'Medium')
    press('Medium', 'ArrowUp', 'Small')
    expect(onChange).toHaveBeenLastCalledWith('small')
  })

  it('ignores keys with a modifier', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    segment('Small').focus()
    fireEvent.keyDown(segment('Small'), { key: 'ArrowRight', metaKey: true })
    expect(segment('Small')).toHaveFocus()
    expect(onChange).not.toHaveBeenCalled()
  })
})
