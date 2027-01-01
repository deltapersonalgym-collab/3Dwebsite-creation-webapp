import type { Change, SiteDocument } from '@mirai/site-schema';
import { apiFetch } from '@/lib/api-client';
import { assetFileUrl } from '@/lib/asset-url';
import { dropBrief, readBrief } from '@/lib/brief';
import type { DraftPayload, EditResponse, RevisionMeta } from '../studio-types';
import type { FileLibrary, LibraryAsset, LibraryState, StudioBackend } from './backend';
import { openStore } from './open-stores';
import type { EditorApi } from './store';

function editorApi(api: string): EditorApi {
  return {
    edit: (body) => apiFetch<EditResponse>(`${api}/edits`, { body }),
    undo: (id, body) => apiFetch<EditResponse>(`${api}/revisions/${id}/undo`, { body }),
    restore: (id, body) => apiFetch<EditResponse>(`${api}/revisions/${id}/restore`, { body }),
    draft: () => apiFetch<DraftPayload>(api),
    revisions: async (before) =>
      (
        await apiFetch<{ revisions: RevisionMeta[] }>(
          `${api}/revisions${before ? `?before=${before}` : ''}`,
        )
      ).revisions,
    document: async (id) =>
      (await apiFetch<{ document: SiteDocument }>(`${api}/revisions/${id}`)).document,
  };
}

/** The files of an organization. */
class ServerFiles implements FileLibrary {
  private state: LibraryState = { assets: [], status: 'loading', uploading: 0 };
  private listeners = new Set<() => void>();
  private asked = false;
  constructor(private readonly orgId: string) {}

  private get api() {
    return `/api/v1/orgs/${this.orgId}/assets`;
  }
  readonly get = () => this.state;
  /** The first subscriber loads the list. */
  readonly subscribe = (l: () => void) => {
    this.listeners.add(l);
    if (!this.asked) void this.load();
    return () => void this.listeners.delete(l);
  };
  private set(patch: Partial<LibraryState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  async load(): Promise<void> {
    this.asked = true;
    try {
      const { assets } = await apiFetch<{ assets: LibraryAsset[] }>(this.api);
      this.set({ assets, status: 'ready' });
    } catch {
      this.asked = false;
      this.set({ status: 'failed' });
    }
  }

  async upload(file: File): Promise<LibraryAsset> {
    const form = new FormData();
    form.set('file', file);
    this.set({ uploading: this.state.uploading + 1 });
    try {
      const added = await apiFetch<LibraryAsset>(this.api, { form });
      this.set({ assets: [added, ...this.state.assets] });
      return added;
    } finally {
      this.set({ uploading: this.state.uploading - 1 });
    }
  }

  readonly url: FileLibrary['url'] = (ref, thumb) => assetFileUrl(this.orgId, ref, thumb);
}

/** One list per organization, so that a file added in one site is there in the next. */
const libraries = new Map<string, ServerFiles>();
function filesOf(orgId: string): ServerFiles {
  let l = libraries.get(orgId);
  if (!l) libraries.set(orgId, (l = new ServerFiles(orgId)));
  return l;
}

/** The site of an organization, edited by one of its members. */
export function serverBackend({
  orgId,
  orgSlug,
  siteId,
}: {
  orgId: string;
  orgSlug: string;
  siteId: string;
}): StudioBackend {
  const org = `/api/v1/orgs/${orgId}`;
  const site = `${org}/sites/${siteId}`;
  const home = `/app/${orgSlug}`;
  const editor = editorApi(site);
  return {
    editor,
    open: (draft) => openStore(site, editor, draft),
    changesOf: async (id) =>
      (await apiFetch<{ changes: Change[] }>(`${site}/revisions/${id}`)).changes,
    files: filesOf(orgId),
    request: (of, path, init) => apiFetch(`${of === 'site' ? site : org}${path}`, init),
    href(to, page) {
      if (to === 'assets') return `${home}/assets`;
      if (to !== 'preview') return `${home}/sites/${siteId}/${to}`;
      const lang = page?.lang ? `?lang=${page.lang}` : '';
      return `/preview/${orgSlug}/${siteId}${page?.slug ? `/${page.slug}` : ''}${lang}`;
    },
    brief: { read: () => readBrief(siteId), drop: () => dropBrief(siteId) },
    home: { href: home },
  };
}
