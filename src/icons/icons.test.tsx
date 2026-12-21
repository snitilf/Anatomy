import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { render } from '@testing-library/react'
import { describe, expect, expectTypeOf, it } from 'vitest'
import type { IconProps } from './Icon'
import styles from './Icon.module.css'
import { Keyboard, Play, SidebarSimple, SquaresFour, X } from './icons'
import { playFill, sidebarSimple, x } from './paths.generated'

const root = process.cwd()
const read = (file: string) => readFileSync(join(root, file), 'utf8')
const sources = readdirSync(join(root, 'src'), { recursive: true, encoding: 'utf8' })
  .map((name) => `src/${name.replaceAll('\\', '/')}`)
  .filter((file) => /\.tsx?$/.test(file))
const names = (list: string) =>
  list
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean)

const module = read('src/icons/icons.tsx')
const components = [...module.matchAll(/^export const (\w+): IconComponent/gm)].map((m) => m[1]!)

describe('the icons', () => {
  it('has the paths that the generator script writes now', () => {
    const fresh = execFileSync(process.execPath, [join(root, 'scripts/generate-icons.ts'), '--stdout'], { cwd: root, encoding: 'utf8' })
    expect(read('src/icons/paths.generated.ts')).toBe(fresh)
  })

  it('draws every icon of the module somewhere in the app', () => {
    const drawn = new Set(
      sources
        .filter((file) => !/\.test\.tsx?$/.test(file))
        .flatMap((file) => [...read(file).matchAll(/import\s*\{([^}]*)\}\s*from\s*'\.\.\/icons\/icons'/g)])
        .flatMap((m) => names(m[1]!)),
    )
    expect(components.length).toBeGreaterThan(40)
    expect(components.filter((name) => !drawn.has(name))).toEqual([])
  })

  it('come from the module only: nothing in src/ imports an icon package', () => {
    const packages = sources.filter((file) => /(?:from|import)\s*\(?\s*['"](?:lucide[\w-]*|@phosphor-icons\/[^'"]*)['"]/.test(read(file)))
    expect(packages).toEqual([])
  })

  it('fills only what plays', () => {
    const imported = /import\s*\{([^}]*)\}\s*from\s*'\.\/paths\.generated'/.exec(module)![1]!
    expect(names(imported).filter((name) => name.endsWith('Fill'))).toEqual(['playFill'])
  })

  it('are 12, 14 or 16px, which the type checker holds at every call', () => {
    expectTypeOf<IconProps['size']>().toEqualTypeOf<12 | 14 | 16>()
    expectTypeOf<keyof IconProps>().toEqualTypeOf<'size' | 'className'>()
  })

  it('draws its path at its size, in the color of the words, hidden from screen readers', () => {
    const svg = render(<X size={12} className="close" />).container.querySelector('svg')!
    expect(Object.fromEntries([...svg.attributes].map((a) => [a.name, a.value]))).toEqual({
      class: 'close',
      width: '12',
      height: '12',
      viewBox: '0 0 256 256',
      fill: 'currentColor',
      'aria-hidden': 'true',
    })
    expect(svg.querySelector('path')!.getAttribute('d')).toBe(x)
  })

  it('fills the Play triangle, and mirrors the sidebar to the side the app has it on', () => {
    const path = (icon: React.JSX.Element) => render(icon).container.querySelector('path')!
    expect(path(<Play size={12} />).getAttribute('d')).toBe(playFill)
    const sidebar = path(<SidebarSimple size={14} />)
    expect(sidebar.getAttribute('d')).toBe(sidebarSimple)
    expect(sidebar.getAttribute('transform')).toBe('matrix(-1 0 0 1 256 0)')
  })

  it('marks the two dense shapes, which the stylesheet puts on whole pixels', () => {
    const classes = (icon: React.JSX.Element) => render(icon).container.querySelector('svg')!.getAttribute('class')
    expect(styles.dense).toBeTruthy()
    for (const Dense of [Keyboard, SquaresFour]) expect(classes(<Dense size={14} />)).toBe(styles.dense)
    expect(classes(<X size={14} />)).toBeFalsy()
  })
})
