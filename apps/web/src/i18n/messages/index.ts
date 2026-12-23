import type { UiLocale } from '../locales';
import { auth } from './auth';
import { canvas } from './canvas';
import { common } from './common';
import { content } from './content';
import { demo } from './demo';
import { editor } from './editor';
import { errorPage } from './errorPage';
import { errors } from './errors';
import { extend } from './extend';
import { inspector } from './inspector';
import { nav } from './nav';
import { org } from './org';
import { panels } from './panels';
import { publish } from './publish';
import { security } from './security';
import { sites } from './sites';
import { studio } from './studio';
import { upgrade } from './upgrade';
import { WITHOUT_AI } from './without-ai';

/** 名前空間の一覧。画面を増やしたらここに足す */
const ALL = {
  common,
  auth,
  security,
  nav,
  errors,
  errorPage,
  sites,
  studio,
  canvas,
  panels,
  inspector,
  demo,
  editor,
  publish,
  org,
  content,
  extend,
  upgrade,
};

export type Messages = { [K in keyof typeof ALL]: (typeof ALL)[K]['ja'] };

/** What the product has here. Its texts do not speak of what it does not have */
export interface Product {
  ai: boolean;
}

const cache = new Map<string, Messages>();
/** On the server, `textsFor` (server/texts.ts) knows the product */
export function messagesFor(locale: UiLocale, { ai }: Product): Messages {
  const key = `${locale}:${ai}`;
  let m = cache.get(key);
  if (!m) {
    m = Object.fromEntries(
      Object.entries(ALL).map(([k, v]) => [k, v[locale]]),
    ) as unknown as Messages;
    if (!ai)
      for (const [path, text] of Object.entries(WITHOUT_AI)) m = replaced(m, path, text[locale]);
    cache.set(key, m);
  }
  return m;
}

/** A copy with another text at the path. The rest stays shared */
function replaced<T>(tree: T, path: string, text: string): T {
  const [name, ...rest] = path.split('.');
  const branch = (tree as Record<string, unknown>)[name!];
  return { ...tree, [name!]: rest.length ? replaced(branch, rest.join('.'), text) : text };
}

/** 試験用：全言語・全名前空間 */
export const ALL_MESSAGES = ALL;
