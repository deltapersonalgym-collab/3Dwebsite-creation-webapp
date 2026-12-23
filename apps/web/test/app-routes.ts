import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const src = path.resolve(import.meta.dirname, '../src');
const app = path.join(src, 'app');

/** The files of this name with their address: "(auth)/login/page.tsx" is "/login" */
export const routes = (name: 'route.ts' | 'page.tsx') =>
  readdirSync(app, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && e.name === name)
    .map((e) => ({
      address: `/${path
        .relative(app, e.parentPath)
        .split(path.sep)
        .filter((s) => s && !s.startsWith('('))
        .join('/')}`,
      source: readFileSync(path.join(e.parentPath, e.name), 'utf8'),
    }));

/** The handlers of the API: one per file and method, with the part of the source that belongs to it */
export const apiHandlers = () =>
  routes('route.ts')
    .filter((r) => r.address.startsWith('/api/'))
    .flatMap(({ address, source }) =>
      source.split(/^(?=export )/m).flatMap((part) => {
        const method = /^export (?:const|async function|function) ([A-Z]+)\b/.exec(part)?.[1];
        return method ? [{ name: `${method} ${address}`, address, part, source }] : [];
      }),
    );

/** The value of a number like `16 * 1024`, defined in this source or in the module it is imported from */
export function numberNamed(name: string, source: string): number {
  const from = new RegExp(`import \\{[^}]*\\b${name}\\b[^}]*\\} from '@/([^']+)'`).exec(
    source,
  )?.[1];
  const text = from ? readFileSync(path.join(src, `${from}.ts`), 'utf8') : source;
  const value = new RegExp(`\\bconst ${name} = ([\\d_ *]+);`).exec(text)?.[1];
  if (!value) throw new Error(`${name} is not a number that can be read here`);
  return value.split('*').reduce((n, factor) => n * Number(factor.replaceAll('_', '')), 1);
}
