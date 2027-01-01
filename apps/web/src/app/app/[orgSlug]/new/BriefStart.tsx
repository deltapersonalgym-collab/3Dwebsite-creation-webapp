'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { BriefField } from '@/components/BriefField';
import { useUpgradePrompt } from '@/components/UpgradePrompt';
import { useLocale, useT } from '@/i18n/client';
import type { MessageKey } from '@/i18n/t';
import { apiFetch, ApiError } from '@/lib/api-client';
import { dropBrief, keepBrief, languageOf, readBrief } from '@/lib/brief';
import { RequestIds } from '@/lib/request-ids';
import './brief-start.css';

const EXAMPLES: [MessageKey, MessageKey][] = [
  ['sites.brief.examples.cafe', 'panels.ai.newSite.cafe'],
  ['sites.brief.examples.product', 'panels.ai.newSite.product'],
  ['sites.brief.examples.studio', 'panels.ai.newSite.studio'],
];

/**
 * A new site begins with a request in words. This makes the empty site and hands the request over to its studio, where
 * the AI builds it under the eyes of the person who asked (studio/ai/chat.tsx).
 */
export function BriefStart({
  orgId,
  orgSlug,
  go = false,
  examples = false,
}: {
  orgId: string;
  orgSlug: string;
  /** Somebody has sent the request already, before they had an account or were signed in. */
  go?: boolean;
  examples?: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  // With a template open, the payment was for that one. Its own prompt says so, in front of this page
  const upgrade = useUpgradePrompt(orgId, undefined, (url) => !url.searchParams.has('template'));
  const [text, setText] = useState('');
  const [making, setMaking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [requestIds] = useState(() => new RequestIds('site'));

  const { show } = upgrade;
  const start = useCallback(
    async (words: string, requestId?: string) => {
      setMaking(true);
      setError(null);
      const site = { name: t('sites.brief.name'), lang: languageOf(words, locale) };
      try {
        const r = await apiFetch<{ site: { id: string } }>(`/api/v1/orgs/${orgId}/sites`, {
          body: { ...site, requestId: requestId ?? requestIds.idFor({ ...site, words }) },
        });
        requestIds.done();
        keepBrief(words, r.site.id);
        dropBrief();
        window.location.assign(`/app/${orgSlug}/sites/${r.site.id}`);
      } catch (e) {
        // With a larger plan somebody comes back to what they wrote
        if (show(e)) keepBrief(words);
        else setError(e instanceof ApiError ? e.message : t('common.unexpectedError'));
        setMaking(false);
      }
    },
    [locale, orgId, orgSlug, requestIds, show, t],
  );

  const began = useRef(false);
  useEffect(() => {
    if (began.current) return;
    began.current = true;
    const kept = readBrief();
    if (!kept) return;
    setText((now) => now || kept.text);
    if (go) void start(kept.text, kept.requestId);
  }, [go, start]);

  return (
    <div className="vx-briefstart">
      <BriefField
        words={{
          label: t('sites.brief.ask'),
          placeholder: t('sites.brief.placeholder'),
          send: t(making ? 'sites.create.pending' : 'sites.brief.send'),
        }}
        text={text}
        onText={setText}
        onSend={() => void start(text.trim())}
        busy={making}
      />
      {error && (
        <p role="alert" className="adm-alert">
          {error}
        </p>
      )}
      {examples && (
        <p className="vx-briefstart__examples">
          <span>{t('sites.brief.examples.lead')}</span>
          {EXAMPLES.map(([name, brief]) => (
            <button key={name} type="button" disabled={making} onClick={() => setText(t(brief))}>
              {t(name)}
            </button>
          ))}
        </p>
      )}
      {upgrade.element}
    </div>
  );
}
