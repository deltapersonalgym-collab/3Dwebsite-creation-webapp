import type { UiLocale } from '@/i18n/locales';
import { NeedsAccount, type AccountNeed, type StudioBackend, type Watched } from '../backend';
import type { LocalEditor } from './local-editor';
import type { LocalFiles } from './local-files';

/** The site of somebody without an account. Nothing here talks to a server. */
export class DemoBackend implements StudioBackend {
  readonly editor: LocalEditor;
  readonly files: LocalFiles;
  readonly keeping: Watched<'idle' | 'kept' | 'failed'>;
  readonly home: StudioBackend['home'];
  readonly setLocale: ((locale: UiLocale) => void) | null;

  constructor(o: Pick<DemoBackend, 'editor' | 'files' | 'keeping' | 'home' | 'setLocale'>) {
    this.editor = o.editor;
    this.files = o.files;
    this.keeping = o.keeping;
    this.home = o.home;
    this.setLocale = o.setLocale;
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
