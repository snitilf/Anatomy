import { defineConfig, type Plugin } from 'vite'

/**
 * The policy of the website. It loads its own files and nothing else: no inline script or style, and nothing from another
 * server. After the first load, the page asks only for its own pictures, those of the walkthrough once Play is pressed.
 * Its script makes no other request; `connect-src` still allows its own origin, because a checker such as Lighthouse reads
 * robots.txt under the policy of the page. `frame-ancestors` is left out: a browser ignores it in a meta tag.
 */
const POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "font-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

const policy = (): Plugin => ({
  name: 'anatomy-site-csp',
  transformIndexHtml: {
    order: 'post',
    handler: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: POLICY }, injectTo: 'head-prepend' }],
  },
})

// The website at https://snitilf.github.io/Anatomy/: a page about Anatomy, with the app under it in demo/. It is a build of
// its own, which `npm run build:site` runs and only `.github/workflows/pages.yml` publishes. Nothing of it is in the app,
// the npm package or the zip.
export default defineConfig({
  root: 'site',
  // Every file is asked for relative to the page, so it runs under the subpath of the hosted copy.
  base: './',
  plugins: [policy()],
  // A file stays a file: the policy allows no `data:` address.
  build: { assetsInlineLimit: 0, modulePreload: { polyfill: false } },
})
