// Zod can compile a fast parser with `new Function`. The anatomy tool does not need the speed, so it turns that off.
// The app turns it off too, because its Content Security Policy blocks `new Function`.
// This module must be the first import of bin/anatomy.ts: imports run in order, and the setting must be in place before any schema
// module loads. Every module that defines a schema imports it first for the same reason: the bundler is free to move the schemas to
// a script that loads beside the first one and runs before the entry's own body. The first script of the page holds no Zod.
import { z } from 'zod'

z.config({ jitless: true })
