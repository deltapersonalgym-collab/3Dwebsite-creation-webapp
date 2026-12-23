import { NeedsAccount, type AccountNeed, type StudioBackend } from '../backend';
import type { Keeper } from './keeper';
import type { LocalEditor } from './local-editor';
import type { LocalFiles } from './local-files';

/** The site of somebody without an account. Nothing here talks to a server. */
export class DemoBackend implements StudioBackend {
  readonly home: StudioBackend['home'];
  readonly setLocale: StudioBackend['setLocale'];
  readonly starts: StudioBackend['starts'];
  readonly legal = { terms: '/terms', privacy: '/privacy' };

  constructor(
    readonly editor: LocalEditor,
    readonly files: LocalFiles,
    readonly keeping: Keeper,
    around: Pick<StudioBackend, 'home' | 'setLocale' | 'starts'>,
  ) {
    this.home = around.home;
    this.setLocale = around.setLocale;
    this.starts = around.starts;
  }

  readonly changesOf = (id: string) => this.editor.changesOf(id);
  readonly href = () => null;
  readonly request: StudioBackend['request'] = async (_of, path, init) => {
    throw new NeedsAccount(needFor(path, init?.body));
  };
}

function needFor(path: string, body: unknown): AccountNeed {
  if (path.startsWith('/brand-lock')) return 'members';
  return (body as { kind?: string } | undefined)?.kind === 'translate' ? 'translate' : 'ai';
}
