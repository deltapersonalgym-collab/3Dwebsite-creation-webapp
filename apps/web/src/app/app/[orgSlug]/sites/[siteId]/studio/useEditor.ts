'use client';

import {
  applyOps,
  EditError,
  type Change,
  type EditOp,
  type SiteDocument,
} from '@mirai/site-schema';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, ApiError } from '@/lib/api-client';
import type { DraftPayload, EditResponse, RevisionMeta } from '../studio-types';

export type SaveState = 'saved' | 'saving' | 'error' | 'conflict';

export interface Notice {
  id: number;
  kind: 'ok' | 'error';
  text: string;
  changes?: Change[];
  /** 「元に戻す」などの操作 */
  action?: { label: string; run: () => void };
}

export interface ConflictState {
  ops: EditOp[];
  summary?: string;
  message: string;
  overlapping: string[];
}

interface Pending {
  ops: EditOp[];
  summary?: string;
  resolve: (ok: boolean) => void;
}

/**
 * 制作スタジオの編集状態。手動の編集は手元ですぐに適用して描き（AI 通信なし）、保存は1件ずつ順に送る。
 * 1回の操作（文字の確定・ドロップ1回）＝1件の編集操作のまとまり＝1つの版。
 * 取り消し・やり直しはサーバーの版（取り消しの版）として記録し、再読み込みしても残る。
 */
export function useEditor(opts: {
  base: string;
  initial: DraftPayload;
  messages: {
    saved: string;
    rebased: string;
    noChange: string;
    saveFailed: string;
    invalid: string;
    undone: (n: number) => string;
    restored: (n: number) => string;
    reloaded: (n: number) => string;
    undoFailed: string;
    nothingToUndo: string;
  };
}) {
  const { base, messages } = opts;
  const [doc, setDoc] = useState<SiteDocument>(opts.initial.document);
  const [head, setHead] = useState(opts.initial.revision);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [conflict, setConflict] = useState<ConflictState | null>(null);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [revisions, setRevisions] = useState<RevisionMeta[]>([]);
  /** この画面で取り消した版（やり直しで、その取り消しの版をさらに取り消す） */
  const [redoStack, setRedoStack] = useState<{ undoRevisionId: string; number: number }[]>([]);
  const [version, setVersion] = useState(0);
  /** やり直しで作った版（取り消しの取り消し）。次の「取り消し」はこれを取り消す */
  const redoMade = useRef(new Set<string>());

  // 保存の列：サーバーで確定した文書と先頭の版を ref で持ち、順に送る
  const confirmed = useRef({ doc: opts.initial.document, head: opts.initial.revision });
  const queue = useRef<Pending[]>([]);
  const running = useRef(false);
  const localDoc = useRef(opts.initial.document);
  const noticeId = useRef(0);

  const notify = useCallback((n: Omit<Notice, 'id'>) => {
    const id = ++noticeId.current;
    setNotices((list) => [...list.slice(-1), { ...n, id }]);
    if (n.kind === 'ok')
      setTimeout(() => setNotices((list) => list.filter((x) => x.id !== id)), 6000);
  }, []);
  const dismiss = useCallback(
    (id: number) => setNotices((list) => list.filter((x) => x.id !== id)),
    [],
  );

  const loadRevisions = useCallback(async () => {
    const r = await apiFetch<{ revisions: RevisionMeta[] }>(`${base}/revisions`);
    setRevisions(r.revisions);
    return r.revisions;
  }, [base]);
  useEffect(() => {
    loadRevisions().catch(() => undefined);
  }, [loadRevisions]);

  const setLocal = (d: SiteDocument) => {
    localDoc.current = d;
    setDoc(d);
  };

  /** サーバーの確定した状態にそろえる（保存の失敗・競合のとき、手元の未保存の変更を戻す） */
  const resetToConfirmed = () => {
    setLocal(confirmed.current.doc);
    setHead(confirmed.current.head);
    setVersion((v) => v + 1);
  };

  const drain = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    try {
      while (queue.current.length) {
        const item = queue.current[0]!;
        setSaveState('saving');
        try {
          const r = await apiFetch<EditResponse>(`${base}/edits`, {
            body: {
              baseRevisionId: confirmed.current.head.id,
              ops: item.ops,
              summary: item.summary,
            },
          });
          confirmed.current = { doc: r.document, head: r.revision };
          queue.current.shift();
          setHead(r.revision);
          // 後ろに未送信の変更がなければ、サーバーの文書を正とする
          if (queue.current.length === 0) setLocal(r.document);
          setConflict(null);
          setSavedAt(Date.now());
          if (r.changed) {
            setRedoStack([]);
            notify({
              kind: 'ok',
              text: r.rebased ? messages.rebased : messages.saved,
              changes: r.changes,
            });
          }
          item.resolve(true);
        } catch (e) {
          const rest = queue.current.splice(0);
          if (e instanceof ApiError && e.code === 'revision_conflict') {
            const d = e.details as { overlappingTargets?: string[] } | null;
            setConflict({
              ops: rest.flatMap((x) => x.ops),
              summary: item.summary,
              message: e.message,
              overlapping: d?.overlappingTargets ?? [],
            });
            setSaveState('conflict');
          } else {
            setSaveState('error');
            notify({
              kind: 'error',
              text: e instanceof ApiError ? e.message : messages.saveFailed,
            });
          }
          resetToConfirmed();
          rest.forEach((x) => x.resolve(false));
          return;
        }
      }
      setSaveState('saved');
      void loadRevisions().catch(() => undefined);
    } finally {
      running.current = false;
    }
  }, [base, loadRevisions, notify]);

  /**
   * 編集操作を手元で適用してすぐに描き、保存の列に積む。保存できたら true。
   * 検証に合格しない操作は適用せず、理由を知らせる。
   */
  const commit = useCallback(
    (ops: EditOp[], summary?: string): Promise<boolean> => {
      let next: SiteDocument;
      try {
        next = applyOps(localDoc.current, ops).document;
      } catch (e) {
        notify({
          kind: 'error',
          text: e instanceof EditError ? `${messages.invalid}（${e.message}）` : messages.invalid,
        });
        return Promise.resolve(false);
      }
      setLocal(next);
      return new Promise<boolean>((resolve) => {
        queue.current.push({ ops, summary, resolve });
        void drain();
      });
    },
    [drain, notify, messages.invalid],
  );

  /** 未送信の保存が終わるのを待つ（取り消し・AI の提案の適用の前） */
  const flush = useCallback(async () => {
    for (let i = 0; i < 100 && (running.current || queue.current.length); i++)
      await new Promise((r) => setTimeout(r, 50));
  }, []);

  /** サーバーの結果（取り消し・復元・AI の適用）を取り込む */
  const adopt = useCallback(
    (r: EditResponse, text: string) => {
      confirmed.current = { doc: r.document, head: r.revision };
      setLocal(r.document);
      setHead(r.revision);
      setVersion((v) => v + 1);
      setSaveState('saved');
      setSavedAt(Date.now());
      notify({ kind: 'ok', text: r.changed ? text : messages.noChange, changes: r.changes });
      void loadRevisions().catch(() => undefined);
    },
    [loadRevisions, notify],
  );

  const revisionAction = useCallback(
    async (rev: { id: string; number: number }, kind: 'undo' | 'restore', force = false) => {
      await flush();
      try {
        const r = await apiFetch<EditResponse>(`${base}/revisions/${rev.id}/${kind}`, {
          body: { baseRevisionId: confirmed.current.head.id, force },
        });
        adopt(r, kind === 'undo' ? messages.undone(rev.number) : messages.restored(rev.number));
        return r;
      } catch (e) {
        if (e instanceof ApiError && e.code === 'undo_conflict' && !force) {
          if (confirm(`${e.message}\n${messages.undoFailed}`))
            return revisionAction(rev, kind, true);
          return null;
        }
        notify({ kind: 'error', text: e instanceof ApiError ? e.message : messages.saveFailed });
        return null;
      }
    },
    [base, flush, adopt, notify],
  );

  /** 直前の変更を取り消す（この画面の操作に限らず、最新の取り消せる版） */
  const undo = useCallback(async () => {
    await flush();
    const list = await loadRevisions();
    const target = list.find(
      (r) => r.undoable && !r.undone && (r.source !== 'undo' || redoMade.current.has(r.id)),
    );
    if (!target) return notify({ kind: 'error', text: messages.nothingToUndo });
    const r = await revisionAction(target, 'undo');
    if (r?.changed)
      setRedoStack((s) => [...s, { undoRevisionId: r.revision.id, number: target.number }]);
  }, [flush, loadRevisions, revisionAction, notify, messages.nothingToUndo]);

  /** やり直す：直前に取り消した操作（取り消しの版）を取り消す */
  const redo = useCallback(async () => {
    const last = redoStack.at(-1);
    if (!last) return;
    const r = await revisionAction({ id: last.undoRevisionId, number: last.number }, 'undo');
    if (r) {
      redoMade.current.add(r.revision.id);
      setRedoStack((s) => s.slice(0, -1));
    }
  }, [redoStack, revisionAction]);

  const reloadLatest = useCallback(async () => {
    await flush();
    const d = await apiFetch<DraftPayload>(base);
    confirmed.current = { doc: d.document, head: d.revision };
    setLocal(d.document);
    setHead(d.revision);
    setConflict(null);
    setSaveState('saved');
    setVersion((v) => v + 1);
    notify({ kind: 'ok', text: messages.reloaded(d.revision.number) });
    await loadRevisions();
    return d;
  }, [base, flush, notify, loadRevisions]);

  /** 競合のとき：自分の変更を最新の版に再適用する */
  const rebase = useCallback(async () => {
    if (!conflict) return;
    try {
      const r = await apiFetch<EditResponse>(`${base}/edits`, {
        body: {
          baseRevisionId: confirmed.current.head.id,
          ops: conflict.ops,
          summary: conflict.summary,
          rebase: true,
        },
      });
      setConflict(null);
      adopt(r, messages.rebased);
    } catch (e) {
      notify({ kind: 'error', text: e instanceof ApiError ? e.message : messages.saveFailed });
    }
  }, [base, conflict, adopt, notify]);

  const lastUndoable = revisions.find(
    (r) => r.undoable && !r.undone && (r.source !== 'undo' || redoMade.current.has(r.id)),
  );

  return {
    doc,
    head,
    saveState,
    savedAt,
    conflict,
    notices,
    dismiss,
    notify,
    revisions,
    loadRevisions,
    commit,
    flush,
    adopt,
    undo,
    redo,
    canUndo: !!lastUndoable,
    canRedo: redoStack.length > 0,
    revisionAction,
    reloadLatest,
    rebase,
    version,
  };
}
