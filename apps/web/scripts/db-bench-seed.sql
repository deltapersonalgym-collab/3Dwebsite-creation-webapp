-- Data for scripts/db-bench.ts: a service after a year or two. 500 organizations, one of them an
-- agency with 200 sites and a tenth of all activity. Runs as a superuser (no triggers, no checks).
-- Ids are derived from names, so that rows can refer to each other without joins.
-- $DOC$ and $MANIFEST$ are replaced by the script with a document and a manifest of realistic size.
set session_replication_role = replica;
set synchronous_commit = off;
set timezone = 'UTC';
select setseed(0.42);

create schema bench;
create function bench.id(kind text, n bigint) returns uuid
  language sql immutable parallel safe as $$ select overlay(overlay(md5(kind || n) placing '4' from 13) placing '8' from 17)::uuid $$;
-- Organization of a site: sites 1-200 belong to organization 1, the others are spread evenly
create function bench.org_of(site bigint) returns bigint
  language sql immutable parallel safe as $$ select case when site <= 200 then 1 else 2 + (site - 201) % 499 end $$;
create function bench.revisions_of(site bigint) returns bigint
  language sql immutable parallel safe as $$ select case when site = 1 then 1500 else 1 + site % 19 end $$;
create function bench.publications_of(site bigint) returns bigint
  language sql immutable parallel safe as $$ select case when site = 1 then 300 else site % 14 end $$;
-- Rows that are written over time: row i of n was written this long ago (a year back until now)
create function bench.at(i bigint, n bigint) returns timestamptz
  language sql stable parallel safe as $$ select now() - (n - i) * (interval '365 days' / n) $$;

insert into users (id, email, display_name, password_hash, email_verified_at, created_at)
select bench.id('user', i), 'user' || i || '@example.test', '利用者 ' || i, repeat('x', 160), now(), bench.at(i, 1500)
  from generate_series(1, 1500) i;
update users set platform_role = 'operator' where email = 'user1500@example.test';

insert into organizations (id, name, slug, created_at)
select bench.id('org', i), '株式会社サンプル ' || i, 'org-' || i, bench.at(i, 500) from generate_series(1, 500) i;

insert into memberships (org_id, user_id, role)
select bench.id('org', i), bench.id('user', i + 500 * r), (array['owner', 'editor', 'viewer'])[r + 1]::member_role
  from generate_series(1, 500) i, generate_series(0, 2) r;

insert into sites (id, org_id, name, slug, subdomain, draft_revision_id, draft_revision_number,
                   published_publication_id, published_at, publication_count, analytics_settings, created_by, updated_at)
select bench.id('site', i), bench.id('org', bench.org_of(i)), 'サイト ' || i, 'site-' || i, 'site-' || i,
       bench.id('rev', i * 10000 + bench.revisions_of(i)), bench.revisions_of(i),
       case when bench.publications_of(i) > 0 then bench.id('pub', i * 10000 + bench.publications_of(i)) end,
       case when bench.publications_of(i) > 0 then now() end, bench.publications_of(i),
       '{"mode":"anonymous"}', bench.id('user', bench.org_of(i)), now() - random() * interval '90 days'
  from generate_series(1, 3000) i;

insert into site_revisions (id, site_id, org_id, number, schema_version, document, ops, inverse_ops, source, summary,
                            author_user_id, undo_of_revision_id, created_at)
select bench.id('rev', i * 10000 + k), bench.id('site', i), bench.id('org', bench.org_of(i)), k, 3, $DOC$::jsonb,
       jsonb_build_array(jsonb_build_object('op', 'update_meta', 'changes', jsonb_build_object('name', repeat('あ', 80)))),
       jsonb_build_array(jsonb_build_object('op', 'update_meta', 'changes', jsonb_build_object('name', repeat('い', 80)))),
       (array['manual', 'ai', 'undo'])[1 + k % 3]::revision_source, '見出しを変更しました ' || k,
       bench.id('user', bench.org_of(i)), case when k % 30 = 2 then bench.id('rev', i * 10000 + k - 1) end,
       now() - (bench.revisions_of(i) - k) * interval '3 hours'
  from generate_series(1, 3000) i, lateral generate_series(1, bench.revisions_of(i)) k;

insert into site_publications (id, org_id, site_id, number, kind, status, revision_id, revision_number, request_id,
                               job_id, manifest, page_count, byte_size, created_by, created_at, finished_at)
select bench.id('pub', i * 10000 + k), bench.id('org', bench.org_of(i)), bench.id('site', i), k, 'publish',
       (case when k % 20 = 1 and k < bench.publications_of(i) then 'failed' else 'succeeded' end)::publication_status,
       bench.id('rev', i * 10000 + 1), 1, 'req-' || k, bench.id('job', i * 10 + k), $MANIFEST$::jsonb, 6, 400000,
       bench.id('user', bench.org_of(i)), now() - (bench.publications_of(i) - k) * interval '1 day', now()
  from generate_series(1, 3000) i, lateral generate_series(1, bench.publications_of(i)) k;

insert into site_reviews (id, org_id, site_id, revision_id, revision_number, status, requested_by, requested_by_name, created_at)
select bench.id('review', i * 100 + k), bench.id('org', bench.org_of(i)), bench.id('site', i), bench.id('rev', i * 10000 + 1), 1,
       (case when k = 1 and i % 10 = 5 then 'pending' else 'approved' end)::review_status,
       bench.id('user', bench.org_of(i) + 500), '利用者', now() - k * interval '5 days'
  from generate_series(1, 3000) i, generate_series(1, 7) k;

insert into assets (id, org_id, site_id, kind, name, current_version, rights, created_by, created_at)
select bench.id('asset', i), bench.id('org', o), case when i % 5 > 0 then
         bench.id('site', case when o = 1 then 1 + i % 200 else 199 + o + 499 * (i % 5) end) end,
       (array['image', 'image', 'image', 'model', 'document'])[1 + i % 5]::asset_kind, 'photo-' || i || '.jpg',
       1 + (i % 10 < 3)::int, 'owned', bench.id('user', o), bench.at(i, 30000)
  from (select i, case when i % 10 = 0 then 1 else 2 + i % 499 end as o from generate_series(1, 30000) i) a;
insert into asset_versions (asset_id, org_id, version, storage_key, content_type, size, sha256, original_filename, created_at)
select bench.id('asset', i), bench.id('org', case when i % 10 = 0 then 1 else 2 + i % 499 end), v, 'org/x/asset/' || i || '/' || v,
       'image/jpeg', 200000 + i % 1000000, md5(i::text) || md5(v::text), 'photo-' || i || '.jpg', bench.at(i, 30000)
  from generate_series(1, 30000) i, lateral generate_series(1, 1 + (i % 10 < 3)::int) v;

insert into business_facts (org_id, site_id, key, category, label, value, source, status)
select bench.id('org', bench.org_of(i)), bench.id('site', i), 'fact.' || k, 'company', '項目 ' || k, '値 ' || k, 'user', 'verified'
  from generate_series(1, 3000) i, generate_series(1, 10) k;

insert into site_domains (org_id, site_id, hostname, status, verification_token, is_primary, cert_status, updated_at)
select bench.id('org', bench.org_of(i)), bench.id('site', i), 'www.example-' || i || '.test',
       (case when i % 20 = 0 then 'released' else 'active' end)::domain_status, md5(i::text), i % 20 > 0, 'issued', now()
  from generate_series(2, 3000, 2) i;

insert into preview_shares (id, org_id, site_id, label, allowed_emails, token, expires_at)
select bench.id('share', i), bench.id('org', bench.org_of(1 + i % 3000)), bench.id('site', 1 + i % 3000), '確認用',
       array['guest@example.test'], md5('share' || i), now() + interval '7 days'
  from generate_series(1, 5000) i;
insert into preview_share_codes (share_id, org_id, email, code_hash, expires_at, created_at)
select bench.id('share', 1 + i % 5000), bench.id('org', bench.org_of(1 + (1 + i % 5000) % 3000)), 'guest@example.test', md5(i::text),
       bench.at(i, 30000) + interval '10 minutes', bench.at(i, 30000)
  from generate_series(1, 30000) i;

insert into fact_syncs (org_id, site_id, status, fact_keys, base_revision_id, ops, changes, created_at)
select bench.id('org', bench.org_of(1 + i % 3000)), bench.id('site', 1 + i % 3000), 'published', array['fact.1'],
       bench.id('rev', (1 + i % 3000) * 10000 + 1), '[]', '[]', bench.at(i, 6000)
  from generate_series(1, 6000) i;

-- One million audit events, a tenth of them in organization 1. 'org.update' is rare
insert into audit_events (id, org_id, actor_user_id, actor_name, actor_email, action, target_type, target_id, data, created_at)
select bench.id('audit', i), bench.id('org', o), case when i % 11 > 0 then bench.id('user', o + 500 * (i % 3)) end, '利用者 ' || o,
       'user' || o || '@example.test',
       case when i % 5000 = 0 then 'org.update' else
         (array['site.revision.manual', 'site.revision.manual', 'site.revision.manual', 'site.publish', 'asset.upload', 'fact.update',
                'member.invite', 'site.revision.ai', 'forms.delivery_retry', 'ai.run.requested', 'site.revision.manual',
                'domain.verify'])[1 + (i / 10) % 12] end,
       case (i / 10) % 12 when 4 then 'asset' when 9 then 'ai_run' else 'site' end,
       case (i / 10) % 12 when 4 then bench.id('asset', 1 + i % 30000) when 9 then bench.id('run', 1 + i % 100000) else site end::text,
       jsonb_build_object('siteId', site, 'revision', i % 100), bench.at(i, 1000000)
  from (select i, o, bench.id('site', case when o = 1 then 1 + (i / 10) % 200 else 199 + o + 499 * (i % 5) end) as site
          from (select i, case when i % 10 = 0 then 1 else 2 + i % 499 end as o from generate_series(1, 1000000) i) a) b;

-- One million finished jobs, 500 planned ones, 3 running
insert into jobs (id, org_id, type, payload, status, attempts, idempotency_key, result, last_error, run_at,
                  started_at, finished_at, created_at, updated_at)
select bench.id('job', i), case when i % 5 > 0 then bench.id('org', case when i % 10 = 1 then 1 else 2 + i % 499 end) end,
       (array['email.send', 'form.deliver', 'email.send', 'form.deliver', 'extension.deliver',
              'email.send', 'form.deliver', 'ai.run', 'site.publish', 'search.sync'])[1 + i % 10],
       jsonb_build_object('outboxId', bench.id('mail', i)), s::job_status, 1, 'key-' || i, '{"sent":true}',
       case when s = 'failed' then '{"code":"unexpected","message":"timeout"}'::jsonb end, t, t, t + interval '2 seconds', t, t
  from (select i, bench.at(i, 1000000) as t, case when i % 50 = 0 then 'failed' when i % 97 = 0 then 'cancelled' else 'succeeded' end as s
          from generate_series(1, 1000000) i) a;
insert into jobs (type, payload, status, idempotency_key, run_at)
select 'org.export.expire', '{}', 'queued', 'planned-' || i, now() + i * interval '10 minutes' from generate_series(1, 500) i;
insert into jobs (type, payload, status, idempotency_key, locked_by, lease_expires_at, started_at)
select 'ai.run', '{}', 'running', 'running-' || i, 'other', now() + interval '1 day', now() from generate_series(1, 3) i;

insert into email_outbox (id, to_address, subject, body_text, kind, status, sent_at, error, created_at)
select bench.id('mail', i), 'user' || i % 1500 || '@example.test', 'お問い合わせがありました', repeat(md5(i::text) || ' お問い合わせの内容 ', 12),
       'form_notify', s::email_status, case when s = 'sent' then t end, case when s = 'failed' then 'timeout' end, t
  from (select i, bench.at(i, 500000) as t, case when i % 50 = 0 then 'failed' else 'sent' end as s from generate_series(1, 500000) i) a;

insert into sessions (user_id, token_hash, expires_at, last_seen_at, user_agent, created_at)
select bench.id('user', 1 + i % 1500), encode(sha256(('session' || i)::bytea), 'hex'), bench.at(i, 200000) + interval '30 days',
       bench.at(i, 200000), 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', bench.at(i, 200000)
  from generate_series(1, 200000) i;
insert into auth_tokens (user_id, kind, token_hash, expires_at, used_at, created_at)
select bench.id('user', 1 + i % 1500), 'password_reset', md5('token' || i), bench.at(i, 50000) + interval '1 hour',
       case when i % 2 = 0 then bench.at(i, 50000) end, bench.at(i, 50000)
  from generate_series(1, 50000) i;
insert into rate_limits (key, window_start, count)
select 'login-ip:' || i, bench.at(i, 100000), 1 + i % 5 from generate_series(1, 100000) i;

-- 300,000 form submissions (site 1 has 50,000), with one or two deliveries each, a tenth with a document
insert into form_submissions (id, org_id, site_id, section_id, page_slug, form_heading, purpose, fields, requester_email, dedupe_key, created_at)
select bench.id('sub', i), bench.id('org', bench.org_of(s)), bench.id('site', s), 'sec_form000001', '', 'お問い合わせ', 'contact',
       jsonb_build_array(jsonb_build_object('name', 'name', 'label', 'お名前', 'value', '山田 ' || i),
                         jsonb_build_object('name', 'message', 'label', '内容', 'value', repeat('資料をください。', 8))),
       'guest' || i || '@example.test', md5('dedupe' || i), bench.at(i, 300000)
  from (select i, case when i % 6 = 0 then 1 else 2 + i % 2999 end as s from generate_series(1, 300000) i) a;
insert into form_deliveries (org_id, site_id, submission_id, channel, target, status, attempts, outbox_id, job_id, sent_at, created_at)
select bench.id('org', bench.org_of(s)), bench.id('site', s), bench.id('sub', i), c::form_channel, 'sales@example.test',
       (case when i % 40 = 0 then 'failed' else 'sent' end)::form_delivery_status, 1,
       case c when 'notify_email' then bench.id('mail', i) when 'document_email' then bench.id('mail', 200000 + i) end,
       bench.id('job', i * 3 + (c = 'webhook')::int), bench.at(i, 300000), bench.at(i, 300000)
  from (select i, case when i % 6 = 0 then 1 else 2 + i % 2999 end as s from generate_series(1, 300000) i) a,
       lateral unnest(case when i % 10 = 0 then array['notify_email', 'document_email']
                           when i % 2 = 0 then array['notify_email', 'webhook'] else array['notify_email'] end) c;

-- One million rows of page views: 1,000 busy sites for 90 days, site 1 for a year
insert into site_analytics_daily (org_id, site_id, day, path, source, ref_host, device, pageviews, entrances)
select bench.id('org', bench.org_of(s)), bench.id('site', s), current_date - d, '/page-' || r, 'search', 'google.com',
       (array['mobile', 'desktop'])[1 + r % 2], 1 + r, 1
  from generate_series(2, 1000) s, generate_series(0, 89) d, generate_series(1, 11) r
union all
select bench.id('org', 1), bench.id('site', 1), current_date - d, '/page-' || r, 'search', 'google.com', 'mobile', 1 + r, 1
  from generate_series(0, 364) d, generate_series(1, 60) r;
insert into site_search_connections (site_id, org_id, provider, status, property, last_synced_at)
select bench.id('site', s), bench.id('org', bench.org_of(s)), 'simulated', 'connected', 'sc-domain:example.test', now() from generate_series(1, 300) s;
insert into site_search_daily (org_id, site_id, day, kind, key, clicks, impressions, position_sum)
select bench.id('org', bench.org_of(s)), bench.id('site', s), current_date - d, 'query', '検索語 ' || r, r, 10 * r, 3
  from generate_series(1, 300) s, generate_series(0, 89) d, generate_series(1, 11) r;

insert into ai_runs (id, org_id, site_id, kind, status, instruction, request_id, requested_revision_id, job_id, summary,
                     cost_micro_yen, charge, created_by, created_at, finished_at)
select bench.id('run', i), bench.id('org', o), bench.id('site', case when o = 1 then 1 + (i / 10) % 200 else 199 + o + 499 * (i % 5) end),
       'edit', (case when i % 25 = 0 then 'failed' else 'succeeded' end)::ai_run_status, '見出しを短くしてください', 'req-' || i,
       bench.id('rev', 10001), bench.id('job', i * 10 + 7), '見出しを短くしました', 1500000, (array['org', 'personal'])[1 + i % 2],
       bench.id('user', o + 500 * (i % 2)), bench.at(i, 100000), bench.at(i, 100000)
  from (select i, case when i % 10 = 0 then 1 else 2 + i % 499 end as o from generate_series(1, 100000) i) a;
insert into ai_run_calls (org_id, run_id, attempt, seq, status, hold_micro_yen, cost_micro_yen, provider_request_id, created_at)
select bench.id('org', case when i % 10 = 0 then 1 else 2 + i % 499 end), bench.id('run', i), 1, q, 'settled', 3000000, 750000,
       md5('call' || i || q), bench.at(i, 100000)
  from generate_series(1, 100000) i, generate_series(1, 2) q;

insert into extensions (id, slug, name) select bench.id('ext', i), 'ext-' || i, '拡張 ' || i from generate_series(1, 3) i;
insert into extension_versions (id, extension_id, version, manifest, status)
select bench.id('extv', i), bench.id('ext', i), '1.0.0', jsonb_build_object('manifestVersion', 1, 'id', 'sample.ext-' || i, 'name', '拡張 ' || i,
         'version', '1.0.0', 'description', '試験用', 'publisher', '{"name":"試験用"}'::jsonb, 'engine', '^1.0.0', 'permissions', '["forms.read"]'::jsonb,
         'webhook', '{"url":"https://example.test/hook","events":["form.submitted"]}'::jsonb), 'approved'
  from generate_series(1, 3) i;
insert into extension_installations (id, org_id, site_id, extension_id, version_id, status, permissions)
select bench.id('inst', i), bench.id('org', bench.org_of(i)), bench.id('site', i), bench.id('ext', 1 + i % 3), bench.id('extv', 1 + i % 3), 'active', array['forms.read']
  from generate_series(1, 1500) i;
insert into extension_deliveries (org_id, site_id, installation_id, extension_id, version_id, event_type, status, created_at)
select bench.id('org', bench.org_of(s)), bench.id('site', s), bench.id('inst', s), bench.id('ext', 1 + s % 3), bench.id('extv', 1 + s % 3),
       'form.submitted', (case when i % 60 = 0 then 'failed' else 'sent' end)::extension_delivery_status, bench.at(i, 200000)
  from (select i, 1 + i % 1500 as s from generate_series(1, 200000) i) a;

insert into support_tickets (id, org_id, created_by, category, subject, status, request_id, last_message_at)
select bench.id('ticket', i), bench.id('org', 1 + i % 500), bench.id('user', 1 + i % 500), 'technical', '表示について', (case when i % 50 = 0 then 'open' else 'closed' end)::support_status,
       'req-' || i, bench.at(i, 5000)
  from generate_series(1, 5000) i;
insert into support_messages (ticket_id, org_id, author_kind, body, request_id, created_at)
select bench.id('ticket', i), bench.id('org', 1 + i % 500), 'customer', repeat('表示が崩れます。', 10), 'req-' || k, bench.at(i, 5000)
  from generate_series(1, 5000) i, generate_series(1, 3) k;
insert into billing_accounts (org_id, source, plan, stripe_customer_id, stripe_subscription_id, subscription_status)
select bench.id('org', i), 'stripe', 'free', 'cus_' || i, null, null from generate_series(1, 500) i;
insert into billing_events (id, type, org_id, customer_id, event_created_at, status, created_at)
select 'evt_' || i, 'invoice.paid', bench.id('org', 1 + i % 500), 'cus_' || (1 + i % 500), bench.at(i, 30000), 'processed', bench.at(i, 30000)
  from generate_series(1, 30000) i;
insert into billing_invoices (org_id, stripe_invoice_id, currency, total, amount_due, amount_paid, issued_at)
select bench.id('org', 1 + i % 500), 'in_' || i, 'jpy', 9800, 0, 9800, bench.at(i, 6000) from generate_series(1, 6000) i;
insert into org_exports (org_id, status, requested_by_name, created_at)
select bench.id('org', 1 + i % 500), 'expired', '利用者', bench.at(i, 1000) from generate_series(1, 1000) i;

-- Site 200 waits for the approval of a change that an AI run made
update organizations set require_publish_approval = true where id = bench.id('org', 1);
update site_revisions set document = jsonb_set(document, '{pages,0,title}', '"変更後"') where id = bench.id('rev', 2000011);
insert into site_reviews (org_id, site_id, revision_id, revision_number, requested_by, requested_by_name)
values (bench.id('org', 1), bench.id('site', 200), bench.id('rev', 2000011), 11, bench.id('user', 501), '利用者');
update ai_runs set result_revision_id = bench.id('rev', 2000011) where id = bench.id('run', 1990);
