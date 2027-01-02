'use client';

import { useEffect, useRef, useState } from 'react';

async function filesIn(entry: FileSystemEntry): Promise<File[]> {
  // The system keeps notes of its own in folders, such as .DS_Store
  if (entry.name.startsWith('.')) return [];
  if (entry.isFile)
    return [await new Promise<File>((ok, no) => (entry as FileSystemFileEntry).file(ok, no))];
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const files: File[] = [];
  for (;;) {
    // A folder is read in parts
    const part = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no));
    if (part.length === 0) return files;
    for (const e of part) files.push(...(await filesIn(e)));
  }
}

async function dropped(data: DataTransfer): Promise<File[]> {
  // Both lists are empty after the event, so they are read first
  const files = [...data.files];
  const entries = [...data.items].map((i) => i.webkitGetAsEntry?.() ?? null);
  if (!entries.some((e) => e?.isDirectory)) return files;
  const all = await Promise.all(entries.map((e) => (e ? filesIn(e) : [])));
  return all.flat();
}

/** Takes files and folders that are dropped anywhere on the page. True while some are held over it */
export function useFileDrop(onFiles: (files: File[]) => void, enabled: boolean): boolean {
  const [over, setOver] = useState(false);
  const latest = useRef(onFiles);
  useEffect(() => {
    latest.current = onFiles;
  });
  useEffect(() => {
    if (!enabled) return;
    const carriesFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
    const onOver = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      e.preventDefault();
      setOver(true);
    };
    // Between two elements of the page there is a next one. Without it, the pointer has left the window
    const onLeave = (e: DragEvent) => {
      if (!e.relatedTarget) setOver(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      e.preventDefault();
      setOver(false);
      void dropped(e.dataTransfer!).then((files) => latest.current(files));
    };
    window.addEventListener('dragenter', onOver);
    window.addEventListener('dragover', onOver);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onOver);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [enabled]);
  return over;
}
