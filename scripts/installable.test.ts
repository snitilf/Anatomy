import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = process.cwd()
const manifest = JSON.parse(readFileSync(join(root, 'public/manifest.webmanifest'), 'utf8')) as {
  name: string
  start_url: string
  scope: string
  display: string
  icons: { src: string; sizes: string; type: string }[]
}

/** The width and height that a PNG file states in its first chunk. */
function pngSize(file: string): string {
  const bytes = readFileSync(file)
  return `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`
}

describe('the install manifest', () => {
  it('opens the page it sits beside, whatever the folder or subpath it is served from', () => {
    for (const url of [manifest.start_url, manifest.scope]) {
      expect(url, 'a url with a scheme or a leading slash would leave the subpath').not.toMatch(/^([a-z][a-z0-9+.-]*:|\/)/i)
      expect(new URL(url, 'http://host/Anatomy/manifest.webmanifest').pathname).toBe('/Anatomy/')
    }
    expect(manifest.display).toBe('standalone')
    expect(manifest.name).toBe('Anatomy')
  })

  it('names icons that exist, relative to the manifest, at 192 and 512', () => {
    expect(manifest.icons.map((i) => i.sizes).sort()).toEqual(['192x192', '512x512'])
    for (const icon of manifest.icons) {
      expect(icon.src).not.toMatch(/^([a-z][a-z0-9+.-]*:|\/)/i)
      const file = join(root, 'public', icon.src)
      expect(existsSync(file), icon.src).toBe(true)
      expect(icon.type).toBe('image/png')
      expect(pngSize(file), icon.src).toBe(icon.sizes)
    }
  })

  it('is linked once from the page, and sends no request that leaves the page', () => {
    const page = readFileSync(join(root, 'index.html'), 'utf8')
    expect(page.match(/<link rel="manifest"[^>]*>/g)).toHaveLength(1)
    expect(page).toContain('href="/manifest.webmanifest"')
    // No service worker: it would add a cache and an update policy.
    expect(page).not.toMatch(/serviceWorker/i)
  })
})
