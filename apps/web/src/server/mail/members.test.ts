import { describe, expect, it } from 'vitest';
import { UI_LOCALES, type UiLocale } from '@/i18n/locales';
import { memberMail, shareCodeMail, withdrawnMail } from './members';
import type { MailText } from './templates';

const url = 'https://app.example.test/app/aoki';
const at = new Date('2026-12-30T00:40:00Z');
const about = { site: 'Studio', by: 'Ken', url };
const reader = (uiLocale: UiLocale) => ({ name: 'Mina', uiLocale });

/** Every mail, with everything that it can say */
const mails = (l: UiLocale): Record<string, MailText> => {
  const to = reader(l);
  return {
    requested: memberMail('review.requested', to, 'Aoki', { ...about, revision: 5, note: 'Note' }),
    restore: memberMail('restore.requested', to, 'Aoki', {
      ...about,
      target: 3,
      revision: 4,
      publishedAt: at,
      live: 7,
      note: 'Note',
    }),
    approved: memberMail('review.approved', to, 'Aoki', { ...about, revision: 5, note: 'Note' }),
    restoreApproved: memberMail('restore.approved', to, 'Aoki', {
      ...about,
      target: 3,
      note: 'Note',
    }),
    rejected: memberMail('review.rejected', to, 'Aoki', {
      ...about,
      of: { revision: 5 },
      note: 'Note',
    }),
    restoreRejected: memberMail('review.rejected', to, 'Aoki', {
      ...about,
      of: { target: 3 },
      note: 'Note',
    }),
    answer: memberMail('support.replied', to, 'Aoki', { about: 'Domain', answer: 'Done.', url }),
    export: memberMail('org.export.ready', to, 'Aoki', {
      org: 'Aoki',
      files: 2,
      bytes: 3_400_000,
      until: at,
      url,
    }),
    deletion: memberMail('org.deletion.requested', to, 'Aoki', {
      ...{ org: 'Aoki', by: 'Ken', at, url },
      stopped: false,
    }),
    deletionForStopped: memberMail('org.deletion.requested', to, 'Aoki', {
      ...{ org: 'Aoki', by: 'Ken', at, url },
      stopped: true,
    }),
    cancelled: memberMail('org.deletion.cancelled', to, 'Aoki', { org: 'Aoki', by: 'Ken', url }),
    blocked: memberMail('org.deletion.blocked', to, 'Aoki', {
      org: 'Aoki',
      reason: 'subscription_active',
      url,
    }),
    deleted: memberMail('org.deleted', to, 'Aoki', { org: 'Aoki', at, sites: 1, assets: 12 }),
    extApproved: memberMail('extension.approved', to, 'Aoki', {
      name: 'Agenda',
      version: '1.2.0',
      note: 'Note',
    }),
    extRejected: memberMail('extension.rejected', to, 'Aoki', {
      name: 'Agenda',
      version: '1.2.0',
      note: 'Note',
    }),
    extStopped: memberMail('extension.stopped', to, 'Aoki', {
      name: 'Agenda',
      version: '1.2.0',
      reason: 'Reason',
      sites: ['Studio', 'Shop'],
    }),
    extDeveloper: memberMail('extension.stopped.developer', to, 'Aoki', {
      name: 'Agenda',
      version: '1.2.0',
      reason: 'Reason',
    }),
    siteStopped: memberMail('site.stopped', to, 'Aoki', {
      site: 'Studio',
      address: 'https://www.example.test/',
      reason: 'Reason',
      url,
      stopped: false,
    }),
    siteStoppedToStopped: memberMail('site.stopped', to, 'Aoki', {
      site: 'Studio',
      address: 'https://www.example.test/',
      reason: 'Reason',
      url,
      stopped: true,
    }),
    ...Object.fromEntries(
      (['online', 'unpublished', 'archived', 'ended', 'deletion', 'offline'] as const).map(
        (now) => [
          `site.resumed ${now}`,
          memberMail('site.resumed', to, 'Aoki', { site: 'Studio', now, url }),
        ],
      ),
    ),
    accountStopped: memberMail('account.disabled', to, null, { reason: 'Reason', url }),
    accountBack: memberMail('account.enabled', to, null, { url }),
    withdrawn: withdrawnMail(to, 'ja', { deleted: ['Aoki'], left: ['Mori'] }),
    code: shareCodeMail(l, 'Studio', '012345'),
  };
};

describe('mails to members', () => {
  it.each(UI_LOCALES)('are complete and in one language (%s)', (l) => {
    for (const [kind, { subject, text }] of Object.entries(mails(l))) {
      const all = `${subject}\n${text}`;
      expect(all, kind).not.toMatch(/undefined|null|NaN|\[object|\{\w+\}/);
      // Particles that depend on the sound before them, where that is certain
      expect(all, kind).not.toMatch(/\(를\)|\(가\)|\(는\)|\(으\)/);
      if (l !== 'ja') expect(all, kind).not.toMatch(/[\u3040-\u30ff\u4e00-\u9fff]/);
      if (l !== 'ko') expect(all, kind).not.toMatch(/[\uac00-\ud7a3]/);
      if (l !== 'en') expect(subject, kind).toMatch(/[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7a3]/);
      expect(subject, kind).not.toContain('\n');
      expect(text, kind).not.toContain('\n\n\n');
      expect(text, kind).toMatch(/\n\n—\nvoxigon\n$/);
    }
  });

  it('leave out what does not apply', () => {
    for (const l of UI_LOCALES) {
      const facts = { ...about, revision: 5 };
      const withNote = memberMail('review.requested', reader(l), 'Aoki', {
        ...facts,
        note: 'Note',
      });
      const without = memberMail('review.requested', reader(l), 'Aoki', { ...facts, note: null });
      expect(withNote.text.split('\n\n')).toHaveLength(without.text.split('\n\n').length + 1);
      expect(without.text).not.toMatch(/\n\n\n|false|null/);
      expect(withdrawnMail(reader(l), 'ja', { deleted: [], left: [] }).text).not.toMatch(
        /: \n|：\n/,
      );
    }
  });

  it('are in Japanese for people who have never chosen a language, except where the page is known', () => {
    const nobody = { name: 'Mina', uiLocale: null };
    const facts = { org: 'Aoki', by: 'Ken', url };
    expect(memberMail('org.deletion.cancelled', nobody, 'Aoki', facts).subject).toBe(
      '【Aoki】組織の削除を取り消しました',
    );
    expect(withdrawnMail(nobody, 'ko', { deleted: [], left: [] }).subject).toContain('탈퇴가');
  });

  it('name the time zone where the reader may live in another one', () => {
    const until = UI_LOCALES.map((l) => mails(l).export!.text.split('\n\n')[2]!);
    expect(until[0]).toContain('2026年12月30日 9:40までに');
    expect(until[1]).toContain('before December 30, 2026 at 9:40 AM (Japan time).');
    expect(until[2]).toContain('2026년 12월 30일 오전 9:40까지');
  });

  it('use the Korean particle that fits the name', () => {
    const stopped = (name: string) =>
      memberMail('extension.stopped', reader('ko'), 'Aoki', {
        name,
        version: '1.0.0',
        reason: 'Reason',
        sites: ['Studio'],
      }).subject;
    expect(stopped('달력')).toBe('[Aoki] 확장 “달력”을 중지했습니다');
    expect(stopped('지도')).toBe('[Aoki] 확장 “지도”를 중지했습니다');
  });
});
