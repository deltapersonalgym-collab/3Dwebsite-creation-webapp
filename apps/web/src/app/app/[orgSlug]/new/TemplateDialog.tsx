'use client';

import type { SiteLang } from '@mirai/site-schema';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';
import { Icon } from '@/components/Icon';
import { useT } from '@/i18n/client';
import { UI_LOCALE_LABELS, UI_LOCALES } from '@/i18n/locales';
import { apiFetch, ApiError } from '@/lib/api-client';
import type { RequestIds } from '@/lib/request-ids';
import '@/components/iconbtn.css';

export type Device = 'desktop' | 'mobile';
export type StageComponent = ComponentType<{
  /** Null for a blank site. */
  template: string | null;
  name: string;
  lang: SiteLang;
  device: Device;
  label: string;
}>;

/**
 * What was typed, for the way back from the payment page. That page is another site, so everything here
 * starts again afterwards.
 */
const KEPT = 'voxigon.new-site';
const keep = (name: string, lang: SiteLang) => {
  try {
    sessionStorage.setItem(KEPT, JSON.stringify({ name, lang }));
  } catch {
    // Storage is off: the name has to be typed again
  }
};
function takeKept(): { name: string; lang: SiteLang } | null {
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEPT) ?? 'null');
    sessionStorage.removeItem(KEPT);
    return typeof kept?.name === 'string' && UI_LOCALES.includes(kept.lang) ? kept : null;
  } catch {
    return null;
  }
}

/**
 * A template at full size, with the name of the new site in place while it is typed. From here the
 * site is created.
 */
export function TemplateDialog({
  orgId,
  orgSlug,
  template,
  title,
  orgName,
  name,
  onName,
  lang,
  onLang,
  Stage,
  requestIds,
  onLimit,
  prompt,
  onClose,
}: {
  orgId: string;
  orgSlug: string;
  template: string | null;
  title: string;
  /** Stands in the page until a name is typed. */
  orgName: string;
  name: string;
  onName: (name: string) => void;
  lang: SiteLang;
  onLang: (lang: SiteLang) => void;
  Stage: StageComponent | null;
  /** They outlive this dialog. After a lost answer somebody may close it and come back */
  requestIds: RequestIds;
  /** Shows the plan that would help, if one does. */
  onLimit: (error: unknown) => boolean;
  /** That prompt. Only what is inside this dialog can be seen while it is open. */
  prompt: ReactNode;
  onClose: () => void;
}) {
  const t = useT();
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [device, setDevice] = useState<Device>('desktop');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const restore = useRef(() => {
    const kept = takeKept();
    if (!kept) return;
    onName(kept.name);
    onLang(kept.lang);
  });
  useEffect(() => restore.current(), []);

  // Layout effect: its cleanup runs while the element is still in the page, so that the focus can go back
  useLayoutEffect(() => {
    const d = dialog.current!;
    if (!d.open) d.showModal();
    // On a touch screen the keyboard would cover the page
    if (window.matchMedia('(pointer: fine)').matches) field.current?.select();
    else d.focus();
    return () => d.close();
  }, []);

  async function create() {
    setPending(true);
    setError(null);
    const site = { name, lang, ...(template ? { template } : {}) };
    try {
      const r = await apiFetch<{ site: { id: string } }>(`/api/v1/orgs/${orgId}/sites`, {
        body: { ...site, requestId: requestIds.idFor(site) },
      });
      requestIds.done();
      window.location.assign(`/app/${orgSlug}/sites/${r.site.id}`);
    } catch (e) {
      if (onLimit(e)) keep(name, lang);
      else setError(e instanceof ApiError ? e.message : t('common.unexpectedError'));
      setPending(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="vx-template"
      tabIndex={-1}
      aria-labelledby={titleId}
      onCancel={(e) => {
        // The prompt for a higher plan is a dialog inside this one
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        if (!pending) onClose();
      }}
    >
      <header className="vx-template__bar">
        <div className="vx-template__title">
          <button
            type="button"
            className="vx-iconbtn"
            aria-label={t('sites.create.back')}
            title={t('sites.create.back')}
            onClick={onClose}
          >
            <Icon name="close" size={18} />
          </button>
          <h2 id={titleId}>{title}</h2>
        </div>
        <div className="vx-template__device">
          {(['desktop', 'mobile'] as const).map((d) => (
            <button
              key={d}
              type="button"
              className="vx-iconbtn"
              aria-label={t(`sites.create.${d}`)}
              title={t(`sites.create.${d}`)}
              aria-pressed={device === d}
              onClick={() => setDevice(d)}
            >
              <Icon name={d} size={18} />
            </button>
          ))}
        </div>
        <form
          method="post"
          className="vx-template__form"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <label>
            <span>{t('sites.create.name')}</span>
            <input
              ref={field}
              name="name"
              className="adm-input"
              required
              maxLength={100}
              autoComplete="off"
              placeholder={t('sites.create.placeholder')}
              value={name}
              onChange={(e) => onName(e.target.value)}
            />
          </label>
          <label title={t('sites.create.langHint')}>
            <span className="vx-visually-hidden">{t('sites.create.lang')}</span>
            <select
              name="lang"
              className="adm-input"
              value={lang}
              onChange={(e) => onLang(e.target.value as SiteLang)}
            >
              {UI_LOCALES.map((l) => (
                <option key={l} value={l} lang={l}>
                  {UI_LOCALE_LABELS[l]}
                </option>
              ))}
            </select>
          </label>
          <button className="adm-btn adm-btn--primary" disabled={pending}>
            {pending ? t('sites.create.pending') : t('sites.create.submit')}
          </button>
        </form>
      </header>
      {error && (
        <div role="alert" className="adm-alert adm-alert--error vx-template__error">
          {error}
        </div>
      )}
      <div className="vx-template__stage">
        {Stage && (
          <Stage
            key={`${template}.${lang}`}
            template={template}
            name={name.trim() || orgName}
            lang={lang}
            device={device}
            label={t('sites.create.view', { name: title })}
          />
        )}
      </div>
      {prompt}
    </dialog>
  );
}
