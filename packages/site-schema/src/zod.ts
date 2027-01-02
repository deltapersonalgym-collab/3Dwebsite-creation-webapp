import { z } from 'zod';

/**
 * zod speeds up its parsers with `new Function` and finds out whether that is allowed by trying it. The pages forbid
 * it (Content-Security-Policy), so the attempt gains nothing there and every page load reports a violation.
 *
 * zod looks at the setting when a schema is created. Every file of this package therefore takes `z` from here (the
 * linter checks it). As the first import of index.ts the setting came too late in bundles that are split into chunks.
 */
if ('document' in globalThis) z.config({ jitless: true });

export { z };
