/** Reads the colors that `tokens.css` writes, as the 8-bit sRGB a browser paints. For the tests that measure them. */

export type Rgba = { r: number; g: number; b: number; a: number }

const encode = (v: number) => Math.round(255 * Math.min(1, Math.max(0, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)))

export function labToRgb(L: number, a: number, b: number, alpha = 1): Rgba {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return {
    r: encode(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: encode(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: encode(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
    a: alpha,
  }
}

/** `#rrggbb`, `oklch(L C H)` or `oklch(L C H / a)`, with plain numbers. */
export function parseColor(raw: string): Rgba {
  const value = raw.trim()
  if (/^#[0-9a-f]{6}$/i.test(value)) {
    const n = Number.parseInt(value.slice(1), 16)
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 }
  }
  const [, L, C, H, alpha = '1'] = /^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*(?:\/\s*([\d.]+)\s*)?\)$/.exec(value) ?? []
  if (!L || !C || !H) throw new Error(`Unsupported color syntax: ${raw}`)
  const hue = (Number(H) * Math.PI) / 180
  return labToRgb(Number(L), Number(C) * Math.cos(hue), Number(C) * Math.sin(hue), Number(alpha))
}

export const hex = ({ r, g, b }: Rgba) => `#${[r, g, b].map((channel) => channel.toString(16).padStart(2, '0')).join('')}`
