'use client';

import { useState } from 'react';
import { CopyButton } from '@/components/CopyButton';
import { Dialog, useConfirm } from '@/components/Dialog';
import { Field } from '@/components/Form';
import { SettingsSection } from '@/components/Settings';
import { useEarlyText } from '@/components/useEarlyText';
import { useT } from '@/i18n/client';
import type { Translate } from '@/i18n/t';
import { apiFetch, ApiError } from '@/lib/api-client';
import type { Acts } from './parts';
import { useServerText } from './server-text';
import type { Domain, PublishSettings, SiteSummary } from './types';

const LOOK = {
  pending: 'adm-badge--warn',
  verified: 'adm-badge--warn',
  failed: 'adm-badge--danger',
  active: 'adm-badge--ok',
};

/** The addresses under which visitors find the site */
export function Domains({
  acts,
  base,
  settings,
  sites,
  canPublish,
  reload,
}: {
  acts: Acts;
  base: string;
  settings: PublishSettings;
  /** The other sites of the organization, to which a domain can be moved */
  sites: SiteSummary[];
  canPublish: boolean;
  reload: () => Promise<void>;
}) {
  const t = useT();
  const [host, setHost] = useState('');
  const early = useEarlyText(setHost);
  const { domains } = settings;

  return (
    <>
      <Subdomain
        key={settings.subdomain}
        acts={acts}
        base={base}
        settings={settings}
        canPublish={canPublish}
        reload={reload}
      />
      <SettingsSection title={t('publish.domains.custom')} help={t('publish.domains.customHelp')}>
        {settings.certSimulated && <p className="adm-muted">{t('publish.domains.simulated')}</p>}
        {domains.length > 0 && (
          <ul className="adm-items publish-domains" aria-label={t('publish.domains.list')}>
            {domains.map((d) => (
              <DomainRow
                key={d.id}
                acts={acts}
                base={base}
                domain={d}
                sites={sites}
                canPublish={canPublish}
                reload={reload}
              />
            ))}
          </ul>
        )}
        {acts.messageAt('domains')}
        {canPublish ? (
          <form
            method="post"
            className="adm-stack"
            onSubmit={(e) => {
              e.preventDefault();
              acts.act('domains', async () => {
                await apiFetch(`${base}/domains`, { body: { hostname: host } });
                setHost('');
                await reload();
                return t('publish.domains.addedNotice');
              });
            }}
          >
            <Field label={t('publish.domains.addLabel')}>
              <input
                ref={early}
                value={host}
                onChange={(e) => setHost(e.target.value)}
                placeholder={t('publish.domains.addPlaceholder')}
                autoCapitalize="none"
                spellCheck={false}
                required
              />
            </Field>
            <div className="adm-actions">
              <button className="adm-btn" disabled={acts.busy || !host.trim()}>
                {t('publish.domains.add')}
              </button>
            </div>
          </form>
        ) : (
          domains.length === 0 && <p className="adm-muted">{t('publish.domains.none')}</p>
        )}
      </SettingsSection>
    </>
  );
}

function Subdomain({
  acts,
  base,
  settings,
  canPublish,
  reload,
}: {
  acts: Acts;
  base: string;
  settings: PublishSettings;
  canPublish: boolean;
  reload: () => Promise<void>;
}) {
  const t = useT();
  const [name, setName] = useState(settings.subdomain);
  return (
    <SettingsSection
      title={t('publish.domains.subdomain')}
      help={t('publish.domains.subdomainHelp')}
    >
      {canPublish ? (
        <form
          method="post"
          className="adm-stack"
          onSubmit={(e) => {
            e.preventDefault();
            acts.act('subdomain', async () => {
              await apiFetch(`${base}/subdomain`, { method: 'PUT', body: { subdomain: name } });
              await reload();
              return t('publish.domains.subdomainChanged');
            });
          }}
        >
          <label className="adm-field">
            <span>{t('publish.domains.subdomain')}</span>
            <span className="adm-affix adm-affix--after">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoCapitalize="none"
                spellCheck={false}
                required
              />
              <span>.{settings.sitesBaseDomain}</span>
            </span>
            <small className="adm-sub">{t('publish.domains.subdomainNote')}</small>
          </label>
          <div className="adm-actions">
            <button className="adm-btn" disabled={acts.busy || name === settings.subdomain}>
              {t('publish.domains.change')}
            </button>
          </div>
        </form>
      ) : (
        <p>
          {settings.subdomain}.{settings.sitesBaseDomain}
        </p>
      )}
      {acts.messageAt('subdomain')}
    </SettingsSection>
  );
}

function DomainRow({
  acts,
  base,
  domain: d,
  sites,
  canPublish,
  reload,
}: {
  acts: Acts;
  base: string;
  domain: Domain;
  sites: SiteSummary[];
  canPublish: boolean;
  reload: () => Promise<void>;
}) {
  const t = useT();
  const say = useServerText();
  const confirm = useConfirm();
  const [moving, setMoving] = useState(false);
  const url = `${base}/domains/${d.id}`;
  const state = d.status === 'verified' && d.certStatus === 'failed' ? 'failed' : d.status;
  const owned = d.status !== 'pending';

  /** Asks for the ownership, and after that for the certificate */
  const check = () =>
    acts.act(`domain:${d.id}`, async () => {
      const { verified } = await apiFetch<{ verified: boolean }>(`${url}/verify`, {
        method: 'POST',
      });
      await reload();
      if (!verified)
        throw new ApiError(400, 'not_verified', t('publish.domains.notVerified'), null);
      return t(owned ? 'publish.domains.recheckNotice' : 'publish.domains.verifiedNotice');
    });
  const remove = async () => {
    const yes = await confirm.ask({
      title: t('publish.domains.removeTitle', { host: d.hostname }),
      text: <Leaving text={t('publish.domains.removeText')} successor={d.successor} />,
      action: t('publish.domains.remove'),
      danger: true,
    });
    if (yes)
      acts.act('domains', async () => {
        const said = await removeDomain(t, base, d);
        await reload();
        return said;
      });
  };

  return (
    <li data-testid={`domain-${d.hostname}`}>
      {confirm.element}
      {moving && (
        <MoveDomain
          domain={d}
          sites={sites}
          onClose={() => setMoving(false)}
          onMove={(site) => {
            setMoving(false);
            acts.act('domains', async () => {
              const { domain } = await apiFetch<{ domain: { newPrimary: string | null } }>(
                `${url}/move`,
                { body: { siteId: site.id } },
              );
              await reload();
              const names = { host: d.hostname, site: site.name };
              return domain.newPrimary
                ? t('publish.domains.movedNoticePrimary', { ...names, primary: domain.newPrimary })
                : t('publish.domains.movedNotice', names);
            });
          }}
        />
      )}
      <div className="publish-state">
        <strong>{d.hostname}</strong>
        <span className={`adm-badge ${LOOK[state]}`}>{t(`publish.domains.status.${state}`)}</span>
        {d.isPrimary && <span className="adm-badge">{t('publish.domains.primary')}</span>}
        {d.status === 'active' && d.certSimulated && (
          <span className="adm-badge">{t('publish.domains.simulatedCert')}</span>
        )}
      </div>
      {canPublish && (
        <div className="publish-domains__actions">
          {d.status === 'active' && (
            <button
              type="button"
              className="adm-btn adm-btn--small adm-btn--ghost"
              disabled={acts.busy}
              onClick={() =>
                acts.act(`domain:${d.id}`, async () => {
                  await apiFetch(`${url}/primary`, { body: { primary: !d.isPrimary } });
                  await reload();
                })
              }
            >
              {t(d.isPrimary ? 'publish.domains.unsetPrimary' : 'publish.domains.setPrimary')}
            </button>
          )}
          {owned && sites.length > 0 && (
            <button
              type="button"
              className="adm-btn adm-btn--small adm-btn--ghost"
              disabled={acts.busy}
              onClick={() => setMoving(true)}
            >
              {t('publish.domains.move')}
            </button>
          )}
          <button
            type="button"
            className="adm-btn adm-btn--small adm-btn--ghost adm-btn--danger"
            disabled={acts.busy}
            onClick={() => void remove()}
          >
            {t('publish.domains.remove')}
          </button>
        </div>
      )}
      {d.status !== 'active' && (
        <div className="publish-dns">
          <p>
            {t(
              state === 'failed'
                ? 'publish.domains.certFailedHint'
                : owned
                  ? 'publish.domains.certHint'
                  : 'publish.domains.dnsHint',
            )}
          </p>
          <DnsRecords domain={d} />
          {d.lastError && <p className="adm-muted">{say.domainError(d.lastError)}</p>}
          {canPublish && (
            <button type="button" className="adm-btn" disabled={acts.busy} onClick={check}>
              {t(owned ? 'publish.domains.recheck' : 'publish.domains.verify')}
            </button>
          )}
        </div>
      )}
      {acts.messageAt(`domain:${d.id}`)}
    </li>
  );
}

/** What has to be entered at the provider of the domain */
function DnsRecords({ domain: { hostname, dns } }: { domain: Domain }) {
  const t = useT();
  const records = [
    { type: 'TXT', use: t('publish.domains.txt'), ...dns.txt },
    { type: 'CNAME', use: t('publish.domains.cname'), ...dns.cname },
    ...dns.a.map((value) => ({ type: 'A', use: t('publish.domains.apex'), name: hostname, value })),
    ...dns.aaaa.map((value) => ({
      type: 'AAAA',
      use: t('publish.domains.apex'),
      name: hostname,
      value,
    })),
  ];
  return (
    <table className="adm-table adm-table--stack publish-dns__records">
      <thead>
        <tr>
          <th scope="col">{t('publish.domains.colType')}</th>
          <th scope="col">{t('publish.domains.colName')}</th>
          <th scope="col">{t('publish.domains.colValue')}</th>
          <th scope="col">
            <span className="vx-visually-hidden">{t('common.copy')}</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {records.map((r) => (
          <tr key={r.type + r.value}>
            <td>
              {r.type}
              <span className="adm-sub">{r.use}</span>
            </td>
            <td data-label={t('publish.domains.colName')}>
              <code>{r.name}</code>
            </td>
            <td data-label={t('publish.domains.colValue')}>
              <code data-testid={r.type === 'TXT' ? 'txt-value' : undefined}>{r.value}</code>
            </td>
            <td className="adm-table__actions">
              <CopyButton text={r.value} className="adm-btn adm-btn--small adm-btn--ghost" />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** What follows when a domain leaves its site */
export function Leaving({ text, successor }: { text: string; successor: string | null }) {
  const t = useT();
  return (
    <>
      <p>{text}</p>
      {successor && <p>{t('publish.domains.successor', { host: successor })}</p>}
    </>
  );
}

/** @returns what is said afterwards */
export async function removeDomain(
  t: Translate,
  base: string,
  { id, hostname: host }: Pick<Domain, 'id' | 'hostname'>,
) {
  const { newPrimary } = await apiFetch<{ newPrimary: string | null }>(`${base}/domains/${id}`, {
    method: 'DELETE',
  });
  return newPrimary
    ? t('publish.domains.removedNoticePrimary', { host, primary: newPrimary })
    : t('publish.domains.removedNotice', { host });
}

function MoveDomain({
  domain: { hostname: host, successor },
  sites,
  onClose,
  onMove,
}: {
  domain: Domain;
  sites: SiteSummary[];
  onClose: () => void;
  onMove: (site: SiteSummary) => void;
}) {
  const t = useT();
  const [id, setId] = useState('');
  const site = sites.find((s) => s.id === id);
  return (
    <Dialog title={t('publish.domains.moveTitle', { host })} onClose={onClose}>
      <form
        method="post"
        className="adm-stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (site) onMove(site);
        }}
      >
        <div className="adm-dialog__text">
          <Leaving text={t('publish.domains.moveText')} successor={successor} />
        </div>
        <Field label={t('publish.domains.moveTarget', { host })}>
          <select value={id} onChange={(e) => setId(e.target.value)} required>
            <option value="">{t('publish.domains.moveTargetPlaceholder')}</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <div className="adm-actions">
          <button className="adm-btn adm-btn--primary" disabled={!site}>
            {t('publish.domains.move')}
          </button>
          <button type="button" className="adm-btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
