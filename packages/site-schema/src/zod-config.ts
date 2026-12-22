import { z } from 'zod';

/**
 * zod speeds up its parsers with `new Function` and finds out whether that is allowed by trying it. The pages of the
 * app forbid it (Content-Security-Policy), so the attempt gains nothing there and every page load reports a
 * violation. This file must be the first import of index.ts: zod looks at the setting when a schema is created.
 */
if ('document' in globalThis) z.config({ jitless: true });
