import { ApiError } from '@/lib/api-client';
import { inspectFile } from '@/lib/files/inspect';
import { FileRefused, tooLarge } from '@/lib/files/refused';
import { uuid } from '@/lib/uuid';
import type { AssetKind, FileLibrary, LibraryAsset, LibraryState } from '../backend';

/** A file somebody without an account has added. It never leaves the browser. */
export interface LocalFile {
  id: string;
  name: string;
  kind: AssetKind;
  contentType: string;
  blob: Blob;
  width: number | null;
  height: number | null;
  details: LibraryAsset['version']['details'];
  addedAt: number;
}

const listed = (f: LocalFile): LibraryAsset => ({
  asset: { id: f.id, name: f.name, kind: f.kind, currentVersion: 1, rights: 'unknown' },
  version: {
    version: 1,
    size: f.blob.size,
    contentType: f.contentType,
    width: f.width,
    height: f.height,
    details: f.details,
  },
});

/** Addresses under which the page can load files from memory. */
export class Addresses {
  private readonly made = new Map<string, string>();
  constructor(private readonly files: readonly LocalFile[]) {}

  readonly of = (id: string): string | null => {
    const known = this.made.get(id);
    if (known) return known;
    const file = this.files.find((f) => f.id === id);
    if (!file) return null;
    const url = URL.createObjectURL(file.blob);
    this.made.set(id, url);
    return url;
  };

  /** Lets go of them. They work again as soon as something asks for them. */
  close() {
    for (const url of this.made.values()) URL.revokeObjectURL(url);
    this.made.clear();
  }
}

/** The files of one piece of work, newest first. They pass the same checks as uploads. */
export class LocalFiles implements FileLibrary {
  private state: LibraryState;
  private listeners = new Set<() => void>();
  private readonly addresses: Addresses;

  constructor(
    readonly files: LocalFile[],
    private readonly o: {
      /** Bytes a file may have. */
      max: number;
      problem(e: FileRefused): string;
      keep?(file: LocalFile): Promise<void>;
    },
  ) {
    this.state = { assets: files.map(listed), status: 'ready', uploading: 0 };
    this.addresses = new Addresses(files);
  }

  readonly get = () => this.state;
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  readonly load = async () => {};
  /** Adds files that have passed the checks already. */
  take(files: LocalFile[]) {
    if (!files.length) return;
    this.files.unshift(...files);
    this.set({ assets: [...files.map(listed), ...this.state.assets] });
  }
  private set(patch: Partial<LibraryState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  readonly upload = async (file: File): Promise<LibraryAsset> => {
    this.set({ uploading: this.state.uploading + 1 });
    try {
      const added = await this.read(file);
      this.take([added]);
      await this.o.keep?.(added);
      return listed(added);
    } catch (e) {
      throw e instanceof FileRefused
        ? new ApiError(e.status, e.code, this.o.problem(e), e.params)
        : e;
    } finally {
      this.set({ uploading: this.state.uploading - 1 });
    }
  };

  private async read(file: File): Promise<LocalFile> {
    const { max } = this.o;
    if (file.size > max) throw tooLarge(max);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const { media, details } = inspectFile(bytes, max);
    return {
      id: uuid(),
      name: file.name.slice(0, 120),
      kind: media.kind,
      contentType: media.contentType,
      // With the type its content has, whatever its name says
      blob: new Blob([bytes], { type: media.contentType }),
      width: media.width ?? null,
      height: media.height ?? null,
      details,
      addedAt: Date.now(),
    };
  }

  readonly url: FileLibrary['url'] = ({ assetId }) => this.addresses.of(assetId);

  close() {
    this.addresses.close();
  }
}
