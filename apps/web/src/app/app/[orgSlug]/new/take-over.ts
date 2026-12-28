import { collectAssetRefs, type SiteDocument, type SiteLang } from '@mirai/site-schema';
import { apiFetch, ApiError } from '@/lib/api-client';
import { mapStrings } from '@/lib/map-strings';
import type { Work } from '../sites/[siteId]/studio/demo/work';

export const latest = ({ log }: Work): SiteDocument => log.at(-1)!.document;

/** Whether somebody has named the site. It begins with a name that only holds the place. */
export const isNamed = (work: Work) => latest(work).meta.name !== work.log[0]!.document.meta.name;

/**
 * The site under a name. Until somebody has named it, the texts of the template that contain the
 * name change with it, as they do when a site is made from the template itself. The name of the site
 * on the landing page is no such stand-in: "voxigon" is also what its solid is called in the 3D.
 */
export function named(work: Work, name: string): SiteDocument {
  const began = work.log[0]!.document;
  const stood = began.meta.name;
  const texts = new Set<string>();
  if (work.template && !isNamed(work))
    mapStrings(began, (text) => {
      if (text.includes(stood)) texts.add(text);
      return text;
    });
  const site = mapStrings(latest(work), (text) =>
    texts.has(text) ? text.replaceAll(stood, name) : text,
  );
  return { ...site, meta: { ...site.meta, name } };
}

/**
 * The site with as many languages as the plan has room for. The texts of the others stay in it, as
 * when a language is removed in the studio: they are back as soon as the language is.
 */
export function fitLanguages(
  site: SiteDocument,
  most: number,
): { site: SiteDocument; left: SiteLang[] } {
  const { languages = [], ...meta } = site.meta;
  const room = Math.max(0, most - 1);
  if (languages.length <= room) return { site, left: [] };
  const kept = languages.slice(0, room);
  return {
    site: { ...site, meta: { ...meta, ...(kept.length ? { languages: kept } : {}) } },
    left: languages.slice(room).map((l) => l.lang),
  };
}

/** The server did not take a file of the site. */
export class FileRejected extends Error {
  constructor(
    readonly file: string,
    readonly reason: unknown,
  ) {
    super(`not uploaded: ${file}`);
    this.name = 'FileRejected';
  }
}

/**
 * Names the request, so that the server makes one site of this state of the work however often it is asked. What is sent
 * may differ from one try to the next, for example in the name.
 */
const requestIdOf = (work: Work) => `${work.id}_${work.log.at(-1)!.id}`;

/**
 * Creates the site in an organization: first its files, then the site with them. Returns its ID. Whatever stops it, the
 * next try goes on from there, also after the page was loaded again. The note about it has to stay as long as the work.
 */
export async function takeOver({
  orgId,
  work,
  site,
  uploaded,
  onFile,
}: {
  orgId: string;
  work: Work;
  site: SiteDocument;
  /** Files that the organization has already. Filled on the way, so that another try goes on. */
  uploaded: Map<string, string>;
  onFile: (number: number, all: number) => void;
}): Promise<string> {
  const api = `/api/v1/orgs/${orgId}`;
  const { name } = site.meta;
  const note = (sent?: string) => noteProgress(orgId, work.id, { name, uploaded, sent });
  note();
  const used = new Set(collectAssetRefs(site).map((ref) => ref.assetId));
  const files = work.files.filter((f) => used.has(f.id) && !uploaded.has(f.id));
  for (const [i, file] of files.entries()) {
    onFile(i + 1, files.length);
    const form = new FormData();
    form.set('file', new File([file.blob], file.name, { type: file.contentType }));
    try {
      const { asset } = await apiFetch<{ asset: { id: string } }>(`${api}/assets`, { form });
      uploaded.set(file.id, asset.id);
      note();
    } catch (e) {
      throw new FileRejected(file.name, e);
    }
  }
  const requestId = requestIdOf(work);
  note(requestId);
  try {
    const created = await apiFetch<{ site: { id: string } }>(`${api}/sites`, {
      body: {
        requestId,
        name,
        ...(work.template ? { template: work.template } : {}),
        document: mapStrings(site, (text) => uploaded.get(text) ?? text),
      },
    });
    return created.site.id;
  } catch (e) {
    // A file has been deleted there since the last try
    if (e instanceof ApiError && e.code === 'asset_missing') {
      uploaded.clear();
      note();
    }
    throw e;
  }
}

/** How far somebody got, for the way back from the payment page. It starts everything here again. */
export interface Progress {
  name: string;
  uploaded: Map<string, string>;
  /** The last request for the site. It may be there, although no answer has said so */
  sent?: string;
}
const keyOf = (orgId: string, work: string) => `voxigon.kept-site.${orgId}.${work}`;

export function readProgress(orgId: string, work: string): Progress | null {
  try {
    const { uploaded, ...rest } = JSON.parse(sessionStorage.getItem(keyOf(orgId, work))!);
    return { ...rest, uploaded: new Map(uploaded) };
  } catch {
    return null;
  }
}
export function noteProgress(orgId: string, work: string, progress: Progress | null) {
  const key = keyOf(orgId, work);
  try {
    if (!progress) sessionStorage.removeItem(key);
    else
      sessionStorage.setItem(
        key,
        JSON.stringify({ ...progress, uploaded: [...progress.uploaded] }),
      );
  } catch {
    // Storage is off: another try starts from the beginning
  }
}

/** Whether the site has been asked for already, as it is now. Then it may be the one that leaves no room in the plan */
export const wasSent = (orgId: string, work: Work) =>
  readProgress(orgId, work.id)?.sent === requestIdOf(work);
