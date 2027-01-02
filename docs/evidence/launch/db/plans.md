# 問い合わせの測定結果（見直しの前 → 後、2026-12-22）

`apps/web/scripts/db-bench.ts` の `report` の出力です。測り方と結論は [README.md](README.md) にあります。

- Statements：1回の操作で送る SQL の数（トランザクションの開始・終了を含む）
- Total：操作全体の時間（5回の中央値。文書の読み取りなど、アプリ側の処理を含む）。ただし次の6つは1回だけ測ったので、揺れが大きい：session of a request、job claim, 20,000 waiting、AI request (with the limits)、delete a site、delete an organization、delete a user。たとえば AI request は 129 → 212 ms だが、SQL の時間の合計は 40 → 36 ms で、読んだページの数も変わっていない
- Slowest statement：いちばん遅い SQL の実行時間（3回の中央値）と、読んだページの数

| Scenario | Statements | Total, ms | Slowest statement, ms | Its pages (8 KB) |
| --- | --- | --- | --- | --- |
| session of a request | 1 | 9.1 → 3.2 | 0.0 | 7 |
| rate limit | 1 | 0.8 → 1.1 | 0.0 → 0.1 | 6 |
| organization context | 6 | 2.2 → 3.6 | 0.0 | 3 |
| my organizations | 4 | 1.3 → 2.1 | 0.0 → 0.1 | 6 |
| members page | 5 | 1.7 → 3.4 | 0.1 | 14 |
| dashboard, 200 sites | 4 | 136.9 → 104.2 | 2.1 → 1.5 | 1168 |
| dashboard, 6 sites | 4 | 10.5 → 4.2 | 0.1 | 41 |
| pending reviews | 5 | 7.1 → 4.0 | 1.9 → 1.6 | 133 |
| studio: draft | 5 | 2.2 → 2.0 | 0.0 | 3 |
| studio: revisions | 6 | 4.1 → 4.6 | 0.7 → 0.5 | 160 → 174 |
| studio: assets | 4 | 32.2 → 23.8 | 12.4 → 15.4 | 9563 → 9564 |
| studio: assets, small organization | 4 | 3.5 → 3.2 | 0.2 → 0.4 | 218 |
| studio: facts | 5 | 1.1 → 2.5 | 0.0 → 0.1 | 12 |
| studio: AI runs | 6 | 2.6 → 3.4 | 0.1 | 53 → 54 |
| studio: review summary | 6 | 1.5 → 1.7 | 0.0 | 9 |
| studio: review summary, approval pending | 25 | 151.0 → 15.2 | 182.9 → 0.0 | 33137 → 52 |
| publications | 7 | 8.5 → 4.1 | 0.5 → 0.3 | 47 → 48 |
| domains | 5 | 3.1 → 3.0 | 0.0 | 3 |
| preview shares | 4 | 3.9 → 1.9 | 0.1 | 3 |
| fact syncs | 5 | 3.5 → 2.0 | 0.1 → 0.0 | 4 |
| extensions of a site | 11 | 29.8 → 6.1 | 20.3 → 0.1 | 4652 → 138 |
| form inbox | 5 | 6.2 → 5.2 | 0.5 → 0.3 | 241 → 212 |
| form inbox, small site | 5 | 5.7 → 3.8 | 0.4 → 0.2 | 253 |
| insights, 90 days | 11 | 569.9 → 271.5 | 376.4 → 223.7 | 144988 → 74486 |
| insights, 90 days, small site | 11 | 12.5 → 8.9 | 1.6 → 1.1 | 29 |
| audit log, first page | 6 | 314.8 → 4.3 | 324.1 → 0.1 | 34024 → 20 |
| audit log, first page, small organization | 6 | 12.1 → 8.0 | 3.4 → 3.5 | 1822 → 1819 |
| audit log, category | 6 | 488.4 → 4.1 | 325.8 → 0.3 | 34024 → 218 |
| audit log, rare category | 6 | 561.6 → 143.9 | 306.9 → 126.3 | 34024 → 33845 |
| audit log, person | 6 | 326.4 → 4.1 | 370.6 → 0.2 | 34024 → 53 |
| audit log, site | 6 | 537.0 → 207.0 | 279.0 → 188.4 | 34024 → 33845 |
| audit log, 50,000 rows back | 6 | 374.1 → 4.0 | 260.7 → 0.2 | 34024 → 21 |
| audit CSV, 30 days | 5 | 121.9 → 151.4 | 21.8 → 16.2 | 2887 |
| usage counters | 8 | 13.1 → 7.4 | 5.5 → 2.5 | 1095 → 26 |
| usage counters, small organization | 8 | 6.5 → 4.8 | 5.1 → 0.1 | 1095 → 32 |
| AI usage of the month | 11 | 11.5 → 7.0 | 6.2 → 4.1 | 3235 → 3236 |
| serve a site by subdomain | 10 | 4.3 → 3.6 | 0.1 | 8 |
| serve a site by domain | 10 | 3.7 → 3.0 | 0.1 | 12 |
| certificate check | 4 | 0.9 → 0.5 | 0.0 | 3 |
| open a preview share | 4 | 1.5 → 1.0 | 0.0 | 6 |
| form submission | 14 | 7.5 → 5.2 | 0.2 → 0.1 | 18 → 13 |
| job claim, nothing due | 1 | 0.7 → 0.6 | 0.1 | 8 → 15 |
| job claim, 20,000 waiting | 2 | 498.3 → 246.5 | 14.8 → 0.1 | 9129 → 28 |
| operators: customers | 604 → 4 | 297.7 → 26.6 | 21.6 → 21.2 | 18000 → 19500 |
| operators: customer | 17 | 14.6 → 13.8 | 6.2 → 1.7 | 1095 → 26 |
| operators: tickets | 5 | 9.0 → 10.6 | 4.6 → 5.4 | 6012 |
| password reset | 4 | 108.3 → 113.9 | 0.0 → 0.1 | 3 |
| AI request (with the limits) | 31 | 129.0 → 211.7 | 34.0 → 31.4 | 30862 → 30864 |
| delete a site | 5 | 2152.0 → 763.7 | 1979.4 → 741.7 | 5 |
| delete an organization | 5 | 403.2 → 255.9 | 296.6 → 146.6 | 5 |
| delete a user | 5 | 1438.7 → 1594.0 | 1293.9 → 1442.2 | 5 |

## studio: review summary, approval pending

```text
-- Before
select "target_id", "actor_user_id", "actor_email", "data" from "audit_events" where ("audit_events"."action" in ($1, $2) and "audit_events"."target_id" in ($3))

Seq Scan on audit_events  (cost=0.00..65636.48 rows=1 width=153) (actual time=132.211..132.212 rows=0 loops=1)
  Filter: ((action = ANY ('{ai.run.requested,ai.proposal.applied}'::text[])) AND (target_id = '5d1f845f-d057-460d-832d-638db3371a7a'::text) AND ((COALESCE(current_setting('app.bypass_rls'::text, true), ''::text) = 'on'::text) OR (org_id = (NULLIF(current_setting('app.org_id'::text, true), ''::text))::uuid)))
  Rows Removed by Filter: 1000000
  Buffers: shared hit=160 read=32977
Planning Time: 0.126 ms
Execution Time: 132.227 ms
```

```text
-- After
select "target_id", "actor_user_id", "actor_email", "data" from "audit_events" where ("audit_events"."action" in ($1, $2) and "audit_events"."target_id" in ($3))

Bitmap Heap Scan on audit_events  (cost=5.37..490.16 rows=1 width=153) (actual time=0.012..0.013 rows=0 loops=1)
  Recheck Cond: (target_id = '5d1f845f-d057-460d-832d-638db3371a7a'::text)
  Filter: ((action = ANY ('{ai.run.requested,ai.proposal.applied}'::text[])) AND ((COALESCE(current_setting('app.bypass_rls'::text, true), ''::text) = 'on'::text) OR (org_id = (NULLIF(current_setting('app.org_id'::text, true), ''::text))::uuid)))
  Buffers: shared hit=3
  ->  Bitmap Index Scan on audit_events_target_idx  (cost=0.00..5.37 rows=126 width=0) (actual time=0.011..0.011 rows=0 loops=1)
        Index Cond: (target_id = '5d1f845f-d057-460d-832d-638db3371a7a'::text)
        Buffers: shared hit=3
Planning Time: 0.085 ms
Execution Time: 0.023 ms
```

## extensions of a site

```text
-- Before
select "id", "org_id", "site_id", "installation_id", "extension_id", "version_id", "event_id", "event_type", "subject_id", "data", "status", "attempts", "last_error", "job_id", "sent_at", "created_at", "updated_at" from "extension_deliveries" where ("extension_deliveries"."installation_id" = $1 and "extension_deliveries"."org_id" = $2) order by "extension_deliveries"."created_at" desc limit $3

Limit  (cost=11152.01..11152.01 rows=2 width=271) (actual time=21.756..21.760 rows=10 loops=1)
  Buffers: shared hit=4637 read=15
  ->  Sort  (cost=11152.01..11152.01 rows=2 width=271) (actual time=21.753..21.755 rows=10 loops=1)
        Sort Key: created_at DESC
        Sort Method: top-N heapsort  Memory: 30kB
        Buffers: shared hit=4637 read=15
        ->  Seq Scan on extension_deliveries  (cost=0.00..11152.00 rows=2 width=271) (actual time=0.242..21.672 rows=133 loops=1)
              Filter: ((installation_id = '8f61fa1c-1150-4b44-833a-068854afad97'::uuid) AND (org_id = 'd448b959-3670-4db7-8092-3122172fb13c'::uuid) AND ((COALESCE(current_setting('app.bypass_rls'::text, true), ''::text) = 'on'::text) OR (org_id = (NULLIF(current_setting('app.org_id'::text, true), ''::text))::uuid)))
              Rows Removed by Filter: 199867
              Buffers: shared hit=4637 read=15
Planning Time: 0.185 ms
Execution Time: 21.795 ms
```

```text
-- After
select "id", "org_id", "site_id", "installation_id", "extension_id", "version_id", "event_id", "event_type", "subject_id", "data", "status", "attempts", "last_error", "job_id", "sent_at", "created_at", "updated_at" from "extension_deliveries" where ("extension_deliveries"."installation_id" = $1 and "extension_deliveries"."org_id" = $2) order by "extension_deliveries"."created_at" desc limit $3

Limit  (cost=467.76..467.77 rows=2 width=276) (actual time=0.244..0.245 rows=10 loops=1)
  Buffers: shared hit=138
  ->  Sort  (cost=467.76..467.77 rows=2 width=276) (actual time=0.243..0.244 rows=10 loops=1)
        Sort Key: created_at DESC
        Sort Method: top-N heapsort  Memory: 30kB
        Buffers: shared hit=138
        ->  Bitmap Heap Scan on extension_deliveries  (cost=5.41..467.75 rows=2 width=276) (actual time=0.031..0.204 rows=139 loops=1)
              Recheck Cond: (installation_id = '8f61fa1c-1150-4b44-833a-068854afad97'::uuid)
              Filter: ((org_id = 'd448b959-3670-4db7-8092-3122172fb13c'::uuid) AND ((COALESCE(current_setting('app.bypass_rls'::text, true), ''::text) = 'on'::text) OR (org_id = (NULLIF(current_setting('app.org_id'::text, true), ''::text))::uuid)))
              Heap Blocks: exact=134
              Buffers: shared hit=138
              ->  Bitmap Index Scan on extension_deliveries_installation_idx  (cost=0.00..5.41 rows=132 width=0) (actual time=0.015..0.015 rows=139 loops=1)
                    Index Cond: (installation_id = '8f61fa1c-1150-4b44-833a-068854afad97'::uuid)
                    Buffers: shared hit=4
Planning Time: 0.066 ms
Execution Time: 0.258 ms
```

## insights, 90 days

```text
-- Before
select "form_deliveries"."status", "email_outbox"."status", count(*)::int from "form_deliveries" inner join "form_submissions" on "form_submissions"."id" = "form_deliveries"."submission_id" left join "email_outbox" on "email_outbox"."id" = "form_deliveries"."outbox_id" where ("form_deliveries"."site_id" = $1 and ("form_submissions"."created_at" at time zone 'Asia/Tokyo')::date between $2::date and $3::date) group by "form_deliveries"."status", "email_outbox"."status"

GroupAggregate  (cost=36932.33..36932.69 rows=4 width=12) (actual time=356.367..357.507 rows=5 loops=1)
  Group Key: form_deliveries.status, email_outbox.status
  Buffers: shared hit=117687 read=27301
  ->  Sort  (cost=36932.33..36932.41 rows=31 width=8) (actual time=355.182..356.065 rows=24640 loops=1)
        Sort Key: form_deliveries.status, email_outbox.status
        Sort Method: quicksort  Memory: 1539kB
        Buffers: shared hit=117687 read=27301
        ->  Nested Loop Left Join  (cost=0.84..36931.56 rows=31 width=8) (actual time=106.847..350.364 rows=24640 loops=1)
              Buffers: shared hit=117687 read=27301
              ->  Nested Loop  (cost=0.42..36808.01 rows=31 width=20) (actual time=106.827..252.809 rows=24640 loops=1)
                    Buffers: shared hit=71642 read=14210
                    ->  Seq Scan on form_submissions  (cost=0.00..32750.00 rows=335 width=16) (actual time=105.798..155.951 rows=16384 loops=1)
                          Filter: (((COALESCE(current_setting('app.bypass_rls'::text, true), ''::text) = 'on'::text) OR (org_id = (NULLIF(current_setting('app.org_id'::text, true), ''::text))::uuid)) AND (((created_at AT TIME ZONE 'Asia/Tokyo'::text))::date >= '2026-09-24'::date) AND (((created_at AT TIME ZONE 'Asia/Tokyo'::text))::date <= '2026-12-22'::date))
                          Rows Removed by Filter: 283616
                          Buffers: shared hit=12515 read=7485
                    ->  Index Scan using form_deliveries_target_uq on form_deliveries  (cost=0.42..12.10 rows=1 width=36) (actual time=0.005..0.006 rows=2 loops=16384)
                          Index Cond: (submission_id = form_submissions.id)
                          Filter: ((site_id = 'a7e7b5f9-6eaa-4375-88e8-445651d49d30'::uuid) AND ((COALESCE(current_setting('app.bypass_rls'::text, true), ''::text) = 'on'::text) OR (org_id = (NULLIF(current_setting('app.org_id'::text, true), ''::text))::uuid)))
                          Rows Removed by Filter: 0
                          Buffers: shared hit=59127 read=6725
              ->  Index Scan using email_outbox_pkey on email_outbox  (cost=0.42..3.99 rows=1 width=20) (actual time=0.004..0.004 rows=1 loops=24640)
                    Index Cond: (id = form_deliveries.outbox_id)
                    Buffers: shared hit=46045 read=13091
Planning:
  Buffers: shared hit=5 read=19
Planning Time: 0.425 ms
Execution Time: 357.551 ms
```

```text
-- After
select "form_deliveries"."status", "email_outbox"."status", count(*)::int from "form_deliveries" inner join "form_submissions" on "form_submissions"."id" = "form_deliveries"."submission_id" left join "email_outbox" on "email_outbox"."id" = "form_deliveries"."outbox_id" where ("form_submissions"."site_id" = $1 and "form_deliveries"."site_id" = $2 and "form_submissions"."created_at" >= ($3::date)::timestamp at time zone 'Asia/Tokyo' and "form_submissions"."created_at" < ($4::date + 1)::timestamp at time zone 'Asia/Tokyo') group by "form_deliveries"."status", "email_outbox"."status"

GroupAggregate  (cost=34812.55..34815.06 rows=4 width=12) (actual time=187.775..188.856 rows=5 loops=1)
  Group Key: form_deliveries.status, email_outbox.status
  Buffers: shared hit=52810 read=21676
  ->  Sort  (cost=34812.55..34813.17 rows=246 width=8) (actual time=186.561..187.428 rows=24640 loops=1)
        Sort Key: form_deliveries.status, email_outbox.status
        Sort Method: quicksort  Memory: 1539kB
        Buffers: shared hit=52810 read=21676
        ->  Nested Loop Left Join  (cost=15275.08..34802.78 rows=246 width=8) (actual time=93.977..182.681 rows=24640 loops=1)
              Buffers: shared hit=52810 read=21676
              ->  Hash Join  (cost=15274.66..33822.88 rows=246 width=20) (actual time=93.962..112.625 rows=24640 loops=1)
                    Hash Cond: (form_submissions.id = form_deliveries.submission_id)
                    Buffers: shared hit=5040 read=10310
                    ->  Bitmap Heap Scan on form_submissions  (cost=503.11..19035.61 rows=2652 width=16) (actual time=1.213..12.645 rows=12326 loops=1)
                          Recheck Cond: ((site_id = 'a7e7b5f9-6eaa-4375-88e8-445651d49d30'::uuid) AND (created_at >= '2026-09-23 15:00:00+00'::timestamp with time zone) AND (created_at < '2026-12-22 15:00:00+00'::timestamp with time zone))
                          Filter: ((COALESCE(current_setting('app.bypass_rls'::text, true), ''::text) = 'on'::text) OR (org_id = (NULLIF(current_setting('app.org_id'::text, true), ''::text))::uuid))
                          Heap Blocks: exact=4929
                          Buffers: shared hit=5040
                          ->  Bitmap Index Scan on form_submissions_site_idx  (cost=0.00..502.45 rows=12002 width=0) (actual time=0.717..0.718 rows=12326 loops=1)
                                Index Cond: ((site_id = 'a7e7b5f9-6eaa-4375-88e8-445651d49d30'::uuid) AND (created_at >= '2026-09-23 15:00:00+00'::timestamp with time zone) AND (created_at < '2026-12-22 15:00:00+00'::timestamp with time zone))
                                Buffers: shared hit=111
                    ->  Hash  (cost=14423.26..14423.26 rows=27863 width=36) (actual time=92.726..92.728 rows=100000 loops=1)
                          Buckets: 131072 (originally 32768)  Batches: 1 (originally 1)  Memory Usage: 7040kB
                          Buffers: shared read=10310
                          ->  Bitmap Heap Scan on form_deliveries  (cost=1193.76..14423.26 rows=27863 width=36) (actual time=3.150..77.309 rows=100000 loops=1)
                                Recheck Cond: (site_id = 'a7e7b5f9-6eaa-4375-88e8-445651d49d30'::uuid)
                                Filter: ((COALESCE(current_setting('app.bypass_rls'::text, true), ''::text) = 'on'::text) OR (org_id = (NULLIF(current_setting('app.org_id'::text, true), ''::text))::uuid))
                                Heap Blocks: exact=10228
                                Buffers: shared read=10310
                                ->  Bitmap Index Scan on form_deliveries_site_idx  (cost=0.00..1186.80 rows=100050 width=0) (actual time=2.018..2.018 rows=100000 loops=1)
                                      Index Cond: (site_id = 'a7e7b5f9-6eaa-4375-88e8-445651d49d30'::uuid)
                                      Buffers: shared read=82
              ->  Index Scan using email_outbox_pkey on email_outbox  (cost=0.42..3.98 rows=1 width=20) (actual time=0.003..0.003 rows=1 loops=24640)
                    Index Cond: (id = form_deliveries.outbox_id)
                    Buffers: shared hit=47770 read=11366
Planning:
  Buffers: shared hit=10 read=14
Planning Time: 0.416 ms
Execution Time: 189.605 ms
```

## audit log, first page

```text
-- Before
select distinct on ("audit_events"."actor_user_id") "actor_user_id", "actor_name", "actor_email" from "audit_events" where ("audit_events"."org_id" = $1 and "audit_events"."actor_user_id" is not null) order by "audit_events"."actor_user_id", "audit_events"."created_at" desc limit $2

Limit  (cost=41038.87..41055.24 rows=500 width=57) (actual time=302.391..315.226 rows=3 loops=1)
  Buffers: shared hit=21 read=34003, temp read=736 written=738
  ->  Unique  (cost=41038.87..41087.93 rows=1498 width=57) (actual time=302.389..315.220 rows=3 loops=1)
        Buffers: shared hit=21 read=34003, temp read=736 written=738
        ->  Sort  (cost=41038.87..41063.40 rows=9812 width=57) (actual time=302.387..311.129 rows=90910 loops=1)
              Sort Key: actor_user_id, created_at DESC
              Sort Method: external merge  Disk: 5888kB
              Buffers: shared hit=21 read=34003, temp read=736 written=738
              ->  Bitmap Heap Scan on audit_events  (cost=4201.37..40388.32 rows=9812 width=57) (actual time=20.238..222.492 rows=90910 loops=1)
                    Recheck Cond: (org_id = 'd448b959-3670-4db7-8092-3122172fb13c'::uuid)
                    Filter: ((actor_user_id IS NOT NULL) AND ((COALESCE(current_setting('app.bypass_rls'::text, true), ''::text) = 'on'::text) OR (org_id = (NULLIF(current_setting('app.org_id'::text, true), ''::text))::uuid)))
                    Rows Removed by Filter: 9090
                    Heap Blocks: exact=33137
                    Buffers: shared hit=21 read=34003
                    ->  Bitmap Index Scan on audit_events_org_idx  (cost=0.00..4198.91 rows=101665 width=0) (actual time=14.402..14.403 rows=100000 loops=1)
                          Index Cond: (org_id = 'd448b959-3670-4db7-8092-3122172fb13c'::uuid)
                          Buffers: shared hit=2 read=885
Planning Time: 0.096 ms
Execution Time: 316.067 ms
```

```text
-- After
select "id", "org_id", "actor_user_id", "actor_name", "actor_email", "action", "target_type", "target_id", "data", "created_at", to_char("created_at" at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') from "audit_events" where "audit_events"."org_id" = $1 order by "audit_events"."created_at" desc, "audit_events"."id" desc limit $2

Limit  (cost=14.37..727.11 rows=51 width=260) (actual time=0.072..0.103 rows=51 loops=1)
  Buffers: shared hit=20
  ->  Incremental Sort  (cost=14.37..139754.02 rows=9999 width=260) (actual time=0.072..0.099 rows=51 loops=1)
        Sort Key: created_at DESC, id DESC
        Presorted Key: created_at
        Full-sort Groups: 2  Sort Method: quicksort  Average Memory: 41kB  Peak Memory: 41kB
        Buffers: shared hit=20
        ->  Index Scan Backward using audit_events_org_idx on audit_events  (cost=0.42..139304.07 rows=9999 width=260) (actual time=0.020..0.074 rows=52 loops=1)
              Index Cond: (org_id = 'd448b959-3670-4db7-8092-3122172fb13c'::uuid)
              Filter: ((COALESCE(current_setting('app.bypass_rls'::text, true), ''::text) = 'on'::text) OR (org_id = (NULLIF(current_setting('app.org_id'::text, true), ''::text))::uuid))
              Buffers: shared hit=20
Planning Time: 0.082 ms
Execution Time: 0.117 ms
```

## audit log, category

```text
-- Before
select distinct on ("audit_events"."actor_user_id") "actor_user_id", "actor_name", "actor_email" from "audit_events" where ("audit_events"."org_id" = $1 and "audit_events"."actor_user_id" is not null) order by "audit_events"."actor_user_id", "audit_events"."created_at" desc limit $2

Limit  (cost=41038.87..41055.24 rows=500 width=57) (actual time=281.498..294.677 rows=3 loops=1)
  Buffers: shared read=34024, temp read=736 written=738
  ->  Unique  (cost=41038.87..41087.93 rows=1498 width=57) (actual time=281.497..294.670 rows=3 loops=1)
        Buffers: shared read=34024, temp read=736 written=738
        ->  Sort  (cost=41038.87..41063.40 rows=9812 width=57) (actual time=281.493..290.486 rows=90910 loops=1)
              Sort Key: actor_user_id, created_at DESC
              Sort Method: external merge  Disk: 5888kB
              Buffers: shared read=34024, temp read=736 written=738
              ->  Bitmap Heap Scan on audit_events  (cost=4201.37..40388.32 rows=9812 width=57) (actual time=15.262..192.820 rows=90910 loops=1)
                    Recheck Cond: (org_id = 'd448b959-3670-4db7-8092-3122172fb13c'::uuid)
                    Filter: ((actor_user_id IS NOT NULL) AND ((COALESCE(current_setting('app.bypass_rls'::text, true), ''::text) = 'on'::text) OR (org_id = (NULLIF(current_setting('app.org_id'::text, true), ''::text))::uuid)))
                    Rows Removed by Filter: 9090
                    Heap Blocks: exact=33137
                    Buffers: shared read=34024
                    ->  Bitmap Index Scan on audit_events_org_idx  (cost=0.00..4198.91 rows=101665 width=0) (actual time=10.718..10.719 rows=100000 loops=1)
                          Index Cond: (org_id = 'd448b959-3670-4db7-8092-3122172fb13c'::uuid)
                          Buffers: shared read=887
Planning Time: 0.104 ms
Execution Time: 295.818 ms
```

```text
-- After
select "id", "org_id", "actor_user_id", "actor_name", "actor_email", "action", "target_type", "target_id", "data", "created_at", to_char("created_at" at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') from "audit_events" where ("audit_events"."org_id" = $1 and ("audit_events"."action" ^@ $2 or "audit_events"."action" ^@ $3)) order by "audit_events"."created_at" desc, "audit_events"."id" desc limit $4

Limit  (cost=165.23..8562.19 rows=51 width=260) (actual time=0.486..0.621 rows=51 loops=1)
  Buffers: shared hit=218
  ->  Incremental Sort  (cost=165.23..139785.30 rows=848 width=260) (actual time=0.485..0.617 rows=51 loops=1)
        Sort Key: created_at DESC, id DESC
        Presorted Key: created_at
        Full-sort Groups: 2  Sort Method: quicksort  Average Memory: 41kB  Peak Memory: 41kB
        Buffers: shared hit=218
        ->  Index Scan Backward using audit_events_org_idx on audit_events  (cost=0.42..139747.14 rows=848 width=260) (actual time=0.020..0.584 rows=52 loops=1)
              Index Cond: (org_id = 'd448b959-3670-4db7-8092-3122172fb13c'::uuid)
              Filter: (((action ^@ 'site.publish'::text) OR (action ^@ 'share.'::text)) AND ((COALESCE(current_setting('app.bypass_rls'::text, true), ''::text) = 'on'::text) OR (org_id = (NULLIF(current_setting('app.org_id'::text, true), ''::text))::uuid)))
              Rows Removed by Filter: 564
              Buffers: shared hit=218
Planning Time: 0.088 ms
Execution Time: 0.676 ms
```

## audit log, rare category

```text
-- Before
select distinct on ("audit_events"."actor_user_id") "actor_user_id", "actor_name", "actor_email" from "audit_events" where ("audit_events"."org_id" = $1 and "audit_events"."actor_user_id" is not null) order by "audit_events"."actor_user_id", "audit_events"."created_at" desc limit $2

Limit  (cost=41038.87..41055.24 rows=500 width=57) (actual time=317.772..337.006 rows=3 loops=1)
  Buffers: shared read=34024, temp read=736 written=738
  ->  Unique  (cost=41038.87..41087.93 rows=1498 width=57) (actual time=317.771..337.000 rows=3 loops=1)
        Buffers: shared read=34024, temp read=736 written=738
        ->  Sort  (cost=41038.87..41063.40 rows=9812 width=57) (actual time=317.768..330.713 rows=90910 loops=1)
              Sort Key: actor_user_id, created_at DESC
              Sort Method: external merge  Disk: 5888kB
              Buffers: shared read=34024, temp read=736 written=738
              ->  Bitmap Heap Scan on audit_events  (cost=4201.37..40388.32 rows=9812 width=57) (actual time=18.106..222.911 rows=90910 loops=1)
                    Recheck Cond: (org_id = 'd448b959-3670-4db7-8092-3122172fb13c'::uuid)
                    Filter: ((actor_user_id IS NOT NULL) AND ((COALESCE(current_setting('app.bypass_rls'::text, true), ''::text) = 'on'::text) OR (org_id = (NULLIF(current_setting('app.org_id'::text, true), ''::text))::uuid)))
                    Rows Removed by Filter: 9090
                    Heap Blocks: exact=33137
                    Buffers: shared read=34024
                    ->  Bitmap Index Scan on audit_events_org_idx  (cost=0.00..4198.91 rows=101665 width=0) (actual time=12.466..12.467 rows=100000 loops=1)
                          Index Cond: (org_id = 'd448b959-3670-4db7-8092-3122172fb13c'::uuid)
                          Buffers: shared read=887
Planning Time: 0.130 ms
Execution Time: 338.149 ms
```

```text
-- After
select "id", "org_id", "actor_user_id", "actor_name", "actor_email", "action", "target_type", "target_id", "data", "created_at", to_char("created_at" at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') from "audit_events" where ("audit_events"."org_id" = $1 and "audit_events"."action" ^@ $2) order by "audit_events"."created_at" desc, "audit_events"."id" desc limit $3

Limit  (cost=39828.09..39828.09 rows=2 width=260) (actual time=161.626..161.638 rows=51 loops=1)
  Buffers: shared hit=6 read=33839
  ->  Sort  (cost=39828.09..39828.09 rows=2 width=260) (actual time=161.624..161.630 rows=51 loops=1)
        Sort Key: created_at DESC, id DESC
        Sort Method: top-N heapsort  Memory: 77kB
        Buffers: shared hit=6 read=33839
        ->  Bitmap Heap Scan on audit_events  (cost=3513.67..39828.08 rows=2 width=260) (actual time=16.725..161.182 rows=200 loops=1)
              Recheck Cond: (org_id = 'd448b959-3670-4db7-8092-3122172fb13c'::uuid)
              Filter: ((action ^@ 'org.'::text) AND ((COALESCE(current_setting('app.bypass_rls'::text, true), ''::text) = 'on'::text) OR (org_id = (NULLIF(current_setting('app.org_id'::text, true), ''::text))::uuid)))
              Rows Removed by Filter: 99802
              Heap Blocks: exact=33137
              Buffers: shared hit=6 read=33839
              ->  Bitmap Index Scan on audit_events_org_actor_idx  (cost=0.00..3513.67 rows=97766 width=0) (actual time=10.448..10.449 rows=100002 loops=1)
                    Index Cond: (org_id = 'd448b959-3670-4db7-8092-3122172fb13c'::uuid)
                    Buffers: shared hit=6 read=702
Planning Time: 0.144 ms
Execution Time: 161.671 ms
```

## audit log, person

```text
-- Before
select distinct on ("audit_events"."actor_user_id") "actor_user_id", "actor_name", "actor_email" from "audit_events" where ("audit_events"."org_id" = $1 and "audit_events"."actor_user_id" is not null) order by "audit_events"."actor_user_id", "audit_events"."created_at" desc limit $2

Limit  (cost=41038.87..41055.24 rows=500 width=57) (actual time=306.352..323.579 rows=3 loops=1)
  Buffers: shared hit=60 read=33964, temp read=736 written=738
  ->  Unique  (cost=41038.87..41087.93 rows=1498 width=57) (actual time=306.350..323.572 rows=3 loops=1)
        Buffers: shared hit=60 read=33964, temp read=736 written=738
        ->  Sort  (cost=41038.87..41063.40 rows=9812 width=57) (actual time=306.347..318.229 rows=90910 loops=1)
              Sort Key: actor_user_id, created_at DESC
              Sort Method: external merge  Disk: 5888kB
              Buffers: shared hit=60 read=33964, temp read=736 written=738
              ->  Bitmap Heap Scan on audit_events  (cost=4201.37..40388.32 rows=9812 width=57) (actual time=22.024..220.740 rows=90910 loops=1)
                    Recheck Cond: (org_id = 'd448b959-3670-4db7-8092-3122172fb13c'::uuid)
                    Filter: ((actor_user_id IS NOT NULL) AND ((COALESCE(current_setting('app.bypass_rls'::text, true), ''::text) = 'on'::text) OR (org_id = (NULLIF(current_setting('app.org_id'::text, true), ''::text))::uuid)))
                    Rows Removed by Filter: 9090
                    Heap Blocks: exact=33137
                    Buffers: shared hit=60 read=33964
                    ->  Bitmap Index Scan on audit_events_org_idx  (cost=0.00..4198.91 rows=101665 width=0) (actual time=16.320..16.320 rows=100000 loops=1)
                          Index Cond: (org_id = 'd448b959-3670-4db7-8092-3122172fb13c'::uuid)
                          Buffers: shared hit=3 read=884
Planning Time: 0.078 ms
Execution Time: 325.006 ms
```

```text
-- After
select "id", "org_id", "actor_user_id", "actor_name", "actor_email", "action", "target_type", "target_id", "data", "created_at", to_char("created_at" at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') from "audit_events" where ("audit_events"."org_id" = $1 and "audit_events"."actor_user_id" = $2) order by "audit_events"."created_at" desc, "audit_events"."id" desc limit $3

Limit  (cost=38.64..1982.42 rows=51 width=260) (actual time=0.106..0.158 rows=51 loops=1)
  Buffers: shared hit=53
  ->  Incremental Sort  (cost=38.64..10824.70 rows=283 width=260) (actual time=0.106..0.153 rows=51 loops=1)
        Sort Key: created_at DESC, id DESC
        Presorted Key: created_at
        Full-sort Groups: 2  Sort Method: quicksort  Average Memory: 41kB  Peak Memory: 41kB
        Buffers: shared hit=53
        ->  Index Scan Backward using audit_events_org_actor_idx on audit_events  (cost=0.42..10811.96 rows=283 width=260) (actual time=0.027..0.119 rows=52 loops=1)
              Index Cond: ((org_id = 'd448b959-3670-4db7-8092-3122172fb13c'::uuid) AND (actor_user_id = '24c9e15e-52af-447c-825b-757e7bee1f9d'::uuid))
              Filter: ((COALESCE(current_setting('app.bypass_rls'::text, true), ''::text) = 'on'::text) OR (org_id = (NULLIF(current_setting('app.org_id'::text, true), ''::text))::uuid))
              Buffers: shared hit=53
Planning Time: 0.131 ms
Execution Time: 0.179 ms
```

## audit log, 50,000 rows back

```text
-- Before
select distinct on ("audit_events"."actor_user_id") "actor_user_id", "actor_name", "actor_email" from "audit_events" where ("audit_events"."org_id" = $1 and "audit_events"."actor_user_id" is not null) order by "audit_events"."actor_user_id", "audit_events"."created_at" desc limit $2

Limit  (cost=41038.87..41055.24 rows=500 width=57) (actual time=261.490..275.707 rows=3 loops=1)
  Buffers: shared hit=20 read=34004, temp read=736 written=738
  ->  Unique  (cost=41038.87..41087.93 rows=1498 width=57) (actual time=261.489..275.701 rows=3 loops=1)
        Buffers: shared hit=20 read=34004, temp read=736 written=738
        ->  Sort  (cost=41038.87..41063.40 rows=9812 width=57) (actual time=261.487..271.299 rows=90910 loops=1)
              Sort Key: actor_user_id, created_at DESC
              Sort Method: external merge  Disk: 5888kB
              Buffers: shared hit=20 read=34004, temp read=736 written=738
              ->  Bitmap Heap Scan on audit_events  (cost=4201.37..40388.32 rows=9812 width=57) (actual time=15.481..191.892 rows=90910 loops=1)
                    Recheck Cond: (org_id = 'd448b959-3670-4db7-8092-3122172fb13c'::uuid)
                    Filter: ((actor_user_id IS NOT NULL) AND ((COALESCE(current_setting('app.bypass_rls'::text, true), ''::text) = 'on'::text) OR (org_id = (NULLIF(current_setting('app.org_id'::text, true), ''::text))::uuid)))
                    Rows Removed by Filter: 9090
                    Heap Blocks: exact=33137
                    Buffers: shared hit=20 read=34004
                    ->  Bitmap Index Scan on audit_events_org_idx  (cost=0.00..4198.91 rows=101665 width=0) (actual time=10.527..10.528 rows=100000 loops=1)
                          Index Cond: (org_id = 'd448b959-3670-4db7-8092-3122172fb13c'::uuid)
                          Buffers: shared hit=2 read=885
Planning Time: 0.148 ms
Execution Time: 276.558 ms
```

```text
-- After
select "id", "org_id", "actor_user_id", "actor_name", "actor_email", "action", "target_type", "target_id", "data", "created_at", to_char("created_at" at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') from "audit_events" where ("audit_events"."org_id" = $1 and ("audit_events"."created_at", "audit_events"."id") < ($2::timestamptz, $3::uuid)) order by "audit_events"."created_at" desc, "audit_events"."id" desc limit $4

Limit  (cost=23.64..1209.22 rows=51 width=260) (actual time=0.094..0.130 rows=51 loops=1)
  Buffers: shared hit=21
  ->  Incremental Sort  (cost=23.64..116838.19 rows=5025 width=260) (actual time=0.093..0.126 rows=51 loops=1)
        Sort Key: created_at DESC, id DESC
        Presorted Key: created_at
        Full-sort Groups: 2  Sort Method: quicksort  Average Memory: 41kB  Peak Memory: 41kB
        Buffers: shared hit=21
        ->  Index Scan Backward using audit_events_org_idx on audit_events  (cost=0.42..116612.06 rows=5025 width=260) (actual time=0.025..0.096 rows=52 loops=1)
              Index Cond: ((org_id = 'd448b959-3670-4db7-8092-3122172fb13c'::uuid) AND (created_at <= '2026-06-23 01:30:30.58+00'::timestamp with time zone))
              Filter: ((ROW(created_at, id) < ROW('2026-06-23 01:30:30.58+00'::timestamp with time zone, 'd448b959-3670-4db7-8092-3122172fb13c'::uuid)) AND ((COALESCE(current_setting('app.bypass_rls'::text, true), ''::text) = 'on'::text) OR (org_id = (NULLIF(current_setting('app.org_id'::text, true), ''::text))::uuid)))
              Buffers: shared hit=21
Planning Time: 0.136 ms
Execution Time: 0.149 ms
```

## usage counters

```text
-- Before
select coalesce(sum("size"), 0) from "asset_versions" where "asset_versions"."org_id" = $1

Aggregate  (cost=2267.37..2267.38 rows=1 width=32) (actual time=5.852..5.853 rows=1 loops=1)
  Buffers: shared hit=1095
  ->  Seq Scan on asset_versions  (cost=0.00..2265.00 rows=948 width=8) (actual time=0.008..5.498 rows=6000 loops=1)
        Filter: ((org_id = 'd448b959-3670-4db7-8092-3122172fb13c'::uuid) AND ((COALESCE(current_setting('app.bypass_rls'::text, true), ''::text) = 'on'::text) OR (org_id = (NULLIF(current_setting('app.org_id'::text, true), ''::text))::uuid)))
        Rows Removed by Filter: 33000
        Buffers: shared hit=1095
Planning Time: 0.121 ms
Execution Time: 5.869 ms
```

```text
-- After
select coalesce(sum("size"), 0) from "asset_versions" where "asset_versions"."org_id" = $1

Aggregate  (cost=320.22..320.23 rows=1 width=32) (actual time=3.792..3.793 rows=1 loops=1)
  Buffers: shared hit=26
  ->  Index Only Scan using asset_versions_org_idx on asset_versions  (cost=0.41..317.86 rows=943 width=8) (actual time=0.024..3.521 rows=6000 loops=1)
        Index Cond: (org_id = 'd448b959-3670-4db7-8092-3122172fb13c'::uuid)
        Filter: ((COALESCE(current_setting('app.bypass_rls'::text, true), ''::text) = 'on'::text) OR (org_id = (NULLIF(current_setting('app.org_id'::text, true), ''::text))::uuid))
        Heap Fetches: 0
        Buffers: shared hit=26
Planning Time: 0.090 ms
Execution Time: 3.814 ms
```

## usage counters, small organization

```text
-- Before
select coalesce(sum("size"), 0) from "asset_versions" where "asset_versions"."org_id" = $1

Aggregate  (cost=2265.01..2265.02 rows=1 width=32) (actual time=5.145..5.146 rows=1 loops=1)
  Buffers: shared hit=1095
  ->  Seq Scan on asset_versions  (cost=0.00..2265.00 rows=1 width=8) (actual time=0.084..5.130 rows=66 loops=1)
        Filter: ((org_id = '042aec8b-8d22-4a46-8d42-8a16b50f640b'::uuid) AND ((COALESCE(current_setting('app.bypass_rls'::text, true), ''::text) = 'on'::text) OR (org_id = (NULLIF(current_setting('app.org_id'::text, true), ''::text))::uuid)))
        Rows Removed by Filter: 38934
        Buffers: shared hit=1095
Planning Time: 0.061 ms
Execution Time: 5.161 ms
```

```text
-- After
select coalesce(sum("size"), 0) from "asset_versions" where "asset_versions"."org_id" = $1

Aggregate  (cost=6.73..6.74 rows=1 width=32) (actual time=0.047..0.047 rows=1 loops=1)
  Buffers: shared hit=5
  ->  Index Only Scan using asset_versions_org_idx on asset_versions  (cost=0.41..6.73 rows=1 width=8) (actual time=0.016..0.041 rows=66 loops=1)
        Index Cond: (org_id = '042aec8b-8d22-4a46-8d42-8a16b50f640b'::uuid)
        Filter: ((COALESCE(current_setting('app.bypass_rls'::text, true), ''::text) = 'on'::text) OR (org_id = (NULLIF(current_setting('app.org_id'::text, true), ''::text))::uuid))
        Heap Fetches: 0
        Buffers: shared hit=5
Planning Time: 0.115 ms
Execution Time: 0.061 ms
```

## job claim, 20,000 waiting

```text
-- Before
update jobs set status = 'running', attempts = attempts + 1, locked_by = $1, lease_expires_at = now() + ($2 * interval '1 millisecond'), started_at = coalesce(started_at, now()), updated_at = now() where id = ( select id from jobs where type in ($3, $4, $5, $6, $7, $8, $9, $10, $11) and cancel_requested = false and ( (status = 'queued' and run_at <= now()) or (status = 'running' and lease_expires_at < now()) ) order by priority asc, run_at asc for update skip locked limit 1 ) returning id

Update on jobs  (cost=1500.69..1508.72 rows=1 width=70) (actual time=51.976..51.983 rows=1 loops=1)
  Buffers: shared hit=9126
  InitPlan 1 (returns $1)
    ->  Limit  (cost=1500.25..1500.27 rows=1 width=34) (actual time=51.857..51.862 rows=1 loops=1)
          Buffers: shared hit=9105
          ->  LockRows  (cost=1500.25..1503.69 rows=275 width=34) (actual time=51.856..51.859 rows=1 loops=1)
                Buffers: shared hit=9105
                ->  Sort  (cost=1500.25..1500.94 rows=275 width=34) (actual time=51.838..51.842 rows=1 loops=1)
                      Sort Key: jobs_1.priority, jobs_1.run_at
                      Sort Method: quicksort  Memory: 2019kB
                      Buffers: shared hit=9104
                      ->  Bitmap Heap Scan on jobs jobs_1  (cost=17.09..1498.88 rows=275 width=34) (actual time=41.731..48.548 rows=20005 loops=1)
                            Recheck Cond: (((status = 'queued'::job_status) AND (run_at <= now())) OR (status = 'running'::job_status))
                            Filter: ((NOT cancel_requested) AND (type = ANY ('{ai.run,domain.certificate,email.send,extension.deliver,form.deliver,org.export,org.export.expire,search.sync,site.publish}'::text[])) AND (((status = 'queued'::job_status) AND (run_at <= now())) OR ((status = 'running'::job_status) AND (lease_expires_at < now()))))
                            Rows Removed by Filter: 4
                            Heap Blocks: exact=9057
                            Buffers: shared hit=9104
                            ->  BitmapOr  (cost=17.07..17.07 rows=405 width=0) (actual time=1.752..1.755 rows=0 loops=1)
                                  Buffers: shared hit=47
                                  ->  Bitmap Index Scan on jobs_claim_idx  (cost=0.00..12.50 rows=405 width=0) (actual time=1.743..1.743 rows=40009 loops=1)
                                        Index Cond: ((status = 'queued'::job_status) AND (run_at <= now()))
                                        Buffers: shared hit=44
                                  ->  Bitmap Index Scan on jobs_claim_idx  (cost=0.00..4.43 rows=1 width=0) (actual time=0.007..0.008 rows=4 loops=1)
                                        Index Cond: (status = 'running'::job_status)
                                        Buffers: shared hit=3
  ->  Index Scan using jobs_pkey on jobs  (cost=0.42..8.46 rows=1 width=70) (actual time=51.883..51.884 rows=1 loops=1)
        Index Cond: (id = $1)
        Buffers: shared hit=9109
Planning Time: 0.218 ms
Execution Time: 52.043 ms
```

```text
-- After
update jobs set status = 'running', attempts = attempts + 1, locked_by = $1, lease_expires_at = now() + ($2 * interval '1 millisecond'), started_at = coalesce(started_at, now()), updated_at = now() where id = ( select id from jobs where type in ($3, $4, $5, $6, $7, $8, $9, $10, $11) and cancel_requested = false and ( (status = 'queued' and run_at <= now()) or (status = 'running' and lease_expires_at < now()) ) order by priority asc, run_at asc for update skip locked limit 1 ) returning id

Update on jobs  (cost=3.51..11.54 rows=1 width=70) (actual time=0.100..0.102 rows=1 loops=1)
  Buffers: shared hit=25
  InitPlan 1 (returns $1)
    ->  Limit  (cost=0.30..3.08 rows=1 width=34) (actual time=0.039..0.040 rows=1 loops=1)
          Buffers: shared hit=5
          ->  LockRows  (cost=0.30..439.41 rows=158 width=34) (actual time=0.039..0.039 rows=1 loops=1)
                Buffers: shared hit=5
                ->  Index Scan using jobs_claim_idx on jobs jobs_1  (cost=0.30..437.83 rows=158 width=34) (actual time=0.033..0.033 rows=1 loops=1)
                      Filter: ((NOT cancel_requested) AND (type = ANY ('{ai.run,domain.certificate,email.send,extension.deliver,form.deliver,org.export,org.export.expire,search.sync,site.publish}'::text[])) AND (((status = 'queued'::job_status) AND (run_at <= now())) OR ((status = 'running'::job_status) AND (lease_expires_at < now()))))
                      Rows Removed by Filter: 3
                      Buffers: shared hit=4
  ->  Index Scan using jobs_pkey on jobs  (cost=0.42..8.46 rows=1 width=70) (actual time=0.051..0.052 rows=1 loops=1)
        Index Cond: (id = $1)
        Buffers: shared hit=9
Planning Time: 0.118 ms
Execution Time: 0.121 ms
```

## operators: customer

```text
-- Before
select coalesce(sum("size"), 0) from "asset_versions" where "asset_versions"."org_id" = $1

Aggregate  (cost=2265.08..2265.09 rows=1 width=32) (actual time=6.378..6.379 rows=1 loops=1)
  Buffers: shared hit=1095
  ->  Seq Scan on asset_versions  (cost=0.00..2265.00 rows=30 width=8) (actual time=0.008..5.784 rows=6000 loops=1)
        Filter: ((org_id = 'd448b959-3670-4db7-8092-3122172fb13c'::uuid) AND ((COALESCE(current_setting('app.bypass_rls'::text, true), ''::text) = 'on'::text) OR (org_id = (NULLIF(current_setting('app.org_id'::text, true), ''::text))::uuid)))
        Rows Removed by Filter: 33000
        Buffers: shared hit=1095
Planning Time: 0.065 ms
Execution Time: 6.398 ms
```

```text
-- After
select coalesce(sum("size"), 0) from "asset_versions" where "asset_versions"."org_id" = $1

Aggregate  (cost=317.93..317.94 rows=1 width=32) (actual time=1.718..1.718 rows=1 loops=1)
  Buffers: shared hit=26
  ->  Index Only Scan using asset_versions_org_idx on asset_versions  (cost=0.41..317.86 rows=30 width=8) (actual time=0.019..1.342 rows=6000 loops=1)
        Index Cond: (org_id = 'd448b959-3670-4db7-8092-3122172fb13c'::uuid)
        Filter: ((COALESCE(current_setting('app.bypass_rls'::text, true), ''::text) = 'on'::text) OR (org_id = (NULLIF(current_setting('app.org_id'::text, true), ''::text))::uuid))
        Heap Fetches: 0
        Buffers: shared hit=26
Planning Time: 0.086 ms
Execution Time: 1.790 ms
```

## delete a site

```text
-- Before
delete from "sites" where "sites"."id" = $1

Delete on sites  (cost=0.28..8.31 rows=0 width=0) (actual time=0.046..0.047 rows=0 loops=1)
  Buffers: shared hit=2 read=3 dirtied=1
  ->  Index Scan using sites_pkey on sites  (cost=0.28..8.31 rows=1 width=6) (actual time=0.029..0.029 rows=1 loops=1)
        Index Cond: (id = 'a7e7b5f9-6eaa-4375-88e8-445651d49d30'::uuid)
        Filter: ((COALESCE(current_setting('app.bypass_rls'::text, true), ''::text) = 'on'::text) OR (org_id = (NULLIF(current_setting('app.org_id'::text, true), ''::text))::uuid))
        Buffers: shared read=3 dirtied=1
Planning Time: 0.129 ms
Trigger for constraint assets_site_id_sites_id_fk on sites: time=2.462 calls=1
Trigger for constraint business_facts_site_id_sites_id_fk on sites: time=0.170 calls=1
Trigger for constraint site_revisions_site_id_sites_id_fk on sites: time=11.210 calls=1
Trigger for constraint ai_runs_site_id_sites_id_fk on sites: time=0.549 calls=1
Trigger for constraint preview_shares_site_id_sites_id_fk on sites: time=0.061 calls=1
Trigger for constraint site_domains_site_id_sites_id_fk on sites: time=0.045 calls=1
Trigger for constraint site_publications_site_id_sites_id_fk on sites: time=0.447 calls=1
Trigger for constraint fact_syncs_site_id_sites_id_fk on sites: time=0.086 calls=1
Trigger for constraint form_deliveries_site_id_sites_id_fk on sites: time=76.609 calls=1
Trigger for constraint form_submissions_site_id_sites_id_fk on sites: time=123.177 calls=1
Trigger for constraint site_form_settings_site_id_sites_id_fk on sites: time=0.148 calls=1
Trigger for constraint site_analytics_daily_site_id_sites_id_fk on sites: time=8.459 calls=1
Trigger for constraint site_search_connections_site_id_sites_id_fk on sites: time=0.123 calls=1
Trigger for constraint site_search_daily_site_id_sites_id_fk on sites: time=0.420 calls=1
Trigger for constraint extension_deliveries_site_id_sites_id_fk on sites: time=0.813 calls=1
Trigger for constraint extension_installations_site_id_sites_id_fk on sites: time=0.130 calls=1
Trigger for constraint site_reviews_site_id_sites_id_fk on sites: time=0.111 calls=1
Trigger for constraint site_reviews_revision_id_site_revisions_id_fk on site_revisions: time=1525.923 calls=1500
Trigger for constraint ai_run_calls_run_id_ai_runs_id_fk on ai_runs: time=1.250 calls=50
Trigger for constraint preview_share_codes_share_id_preview_shares_id_fk on preview_shares: time=0.155 calls=1
Trigger for constraint form_deliveries_submission_id_form_submissions_id_fk on form_submissions: time=445.729 calls=50006
Trigger for constraint extension_deliveries_installation_id_extension_installations_id on extension_installations: time=20.050 calls=1
Execution Time: 2222.536 ms
assets_site_id_sites_id_fk: 2.443 ms, 1 calls
site_revisions_site_id_sites_id_fk: 7.474 ms, 1 calls
form_deliveries_site_id_sites_id_fk: 58.755 ms, 1 calls
form_submissions_site_id_sites_id_fk: 110.672 ms, 1 calls
site_analytics_daily_site_id_sites_id_fk: 7.989 ms, 1 calls
site_reviews_revision_id_site_revisions_id_fk: 1329.692 ms, 1500 calls
ai_run_calls_run_id_ai_runs_id_fk: 1.111 ms, 50 calls
form_deliveries_submission_id_form_submissions_id_fk: 436.538 ms, 50006 calls
extension_deliveries_installation_id_extension_installations_id: 18.116 ms, 1 calls
```

```text
-- After
delete from "sites" where "sites"."id" = $1

Delete on sites  (cost=0.28..8.31 rows=0 width=0) (actual time=0.072..0.072 rows=0 loops=1)
  Buffers: shared hit=2 read=3 dirtied=1
  ->  Index Scan using sites_pkey on sites  (cost=0.28..8.31 rows=1 width=6) (actual time=0.044..0.045 rows=1 loops=1)
        Index Cond: (id = 'a7e7b5f9-6eaa-4375-88e8-445651d49d30'::uuid)
        Filter: ((COALESCE(current_setting('app.bypass_rls'::text, true), ''::text) = 'on'::text) OR (org_id = (NULLIF(current_setting('app.org_id'::text, true), ''::text))::uuid))
        Buffers: shared read=3 dirtied=1
Planning Time: 0.145 ms
Trigger for constraint assets_site_id_sites_id_fk on sites: time=3.805 calls=1
Trigger for constraint business_facts_site_id_sites_id_fk on sites: time=0.245 calls=1
Trigger for constraint site_revisions_site_id_sites_id_fk on sites: time=10.998 calls=1
Trigger for constraint ai_runs_site_id_sites_id_fk on sites: time=0.487 calls=1
Trigger for constraint preview_shares_site_id_sites_id_fk on sites: time=0.078 calls=1
Trigger for constraint site_domains_site_id_sites_id_fk on sites: time=0.056 calls=1
Trigger for constraint site_publications_site_id_sites_id_fk on sites: time=0.399 calls=1
Trigger for constraint fact_syncs_site_id_sites_id_fk on sites: time=0.122 calls=1
Trigger for constraint form_deliveries_site_id_sites_id_fk on sites: time=89.309 calls=1
Trigger for constraint form_submissions_site_id_sites_id_fk on sites: time=139.978 calls=1
Trigger for constraint site_form_settings_site_id_sites_id_fk on sites: time=0.155 calls=1
Trigger for constraint site_analytics_daily_site_id_sites_id_fk on sites: time=8.394 calls=1
Trigger for constraint site_search_connections_site_id_sites_id_fk on sites: time=0.174 calls=1
Trigger for constraint site_search_daily_site_id_sites_id_fk on sites: time=0.414 calls=1
Trigger for constraint extension_deliveries_site_id_sites_id_fk on sites: time=0.847 calls=1
Trigger for constraint extension_installations_site_id_sites_id_fk on sites: time=0.096 calls=1
Trigger for constraint site_reviews_site_id_sites_id_fk on sites: time=0.106 calls=1
Trigger for constraint site_reviews_revision_id_site_revisions_id_fk on site_revisions: time=5.336 calls=1500
Trigger for constraint ai_run_calls_run_id_ai_runs_id_fk on ai_runs: time=1.424 calls=50
Trigger for constraint preview_share_codes_share_id_preview_shares_id_fk on preview_shares: time=0.148 calls=1
Trigger for constraint form_deliveries_submission_id_form_submissions_id_fk on form_submissions: time=435.762 calls=50012
Trigger for constraint extension_deliveries_installation_id_extension_installations_id on extension_installations: time=1.612 calls=1
Execution Time: 703.850 ms
assets_site_id_sites_id_fk: 3.781 ms, 1 calls
site_revisions_site_id_sites_id_fk: 9.214 ms, 1 calls
form_deliveries_site_id_sites_id_fk: 64.344 ms, 1 calls
form_submissions_site_id_sites_id_fk: 221.021 ms, 1 calls
site_analytics_daily_site_id_sites_id_fk: 9.69 ms, 1 calls
extension_deliveries_site_id_sites_id_fk: 1.359 ms, 1 calls
site_reviews_revision_id_site_revisions_id_fk: 7.129 ms, 1500 calls
ai_run_calls_run_id_ai_runs_id_fk: 2.009 ms, 50 calls
form_deliveries_submission_id_form_submissions_id_fk: 416.015 ms, 50012 calls
```

## delete an organization

```text
-- Before
delete from "organizations" where "organizations"."id" = $1

Delete on organizations  (cost=0.27..8.31 rows=0 width=0) (actual time=0.059..0.060 rows=0 loops=1)
  Buffers: shared hit=3 read=2 written=1
  ->  Index Scan using organizations_pkey on organizations  (cost=0.27..8.31 rows=1 width=6) (actual time=0.034..0.035 rows=1 loops=1)
        Index Cond: (id = '042aec8b-8d22-4a46-8d42-8a16b50f640b'::uuid)
        Filter: ((COALESCE(current_setting('app.bypass_rls'::text, true), ''::text) = 'on'::text) OR (id = (NULLIF(current_setting('app.org_id'::text, true), ''::text))::uuid))
        Buffers: shared hit=1 read=2 written=1
Planning Time: 0.093 ms
Trigger for constraint asset_versions_org_id_organizations_id_fk on organizations: time=6.517 calls=1
Trigger for constraint assets_org_id_organizations_id_fk on organizations: time=0.247 calls=1
Trigger for constraint audit_events_org_id_organizations_id_fk on organizations: time=12.026 calls=1
Trigger for constraint business_facts_org_id_organizations_id_fk on organizations: time=2.689 calls=1
Trigger for constraint invitations_org_id_organizations_id_fk on organizations: time=0.066 calls=1
Trigger for constraint memberships_org_id_organizations_id_fk on organizations: time=0.072 calls=1
Trigger for constraint site_revisions_org_id_organizations_id_fk on organizations: time=0.470 calls=1
Trigger for constraint sites_org_id_organizations_id_fk on organizations: time=0.066 calls=1
Trigger for constraint jobs_org_id_organizations_id_fk on organizations: time=6.648 calls=1
Trigger for constraint ai_runs_org_id_organizations_id_fk on organizations: time=0.602 calls=1
Trigger for constraint preview_share_codes_org_id_organizations_id_fk on organizations: time=3.161 calls=1
Trigger for constraint preview_shares_org_id_organizations_id_fk on organizations: time=0.618 calls=1
Trigger for constraint site_domains_org_id_organizations_id_fk on organizations: time=0.259 calls=1
Trigger for constraint site_publications_org_id_organizations_id_fk on organizations: time=9.712 calls=1
Trigger for constraint fact_syncs_org_id_organizations_id_fk on organizations: time=0.715 calls=1
Trigger for constraint form_deliveries_org_id_organizations_id_fk on organizations: time=31.942 calls=1
Trigger for constraint form_submissions_org_id_organizations_id_fk on organizations: time=41.726 calls=1
Trigger for constraint site_form_settings_org_id_organizations_id_fk on organizations: time=0.066 calls=1
Trigger for constraint site_analytics_daily_org_id_organizations_id_fk on organizations: time=0.571 calls=1
Trigger for constraint site_search_connections_org_id_organizations_id_fk on organizations: time=0.103 calls=1
Trigger for constraint site_search_daily_org_id_organizations_id_fk on organizations: time=0.340 calls=1
Trigger for constraint extension_deliveries_org_id_organizations_id_fk on organizations: time=14.464 calls=1
Trigger for constraint extension_installations_org_id_organizations_id_fk on organizations: time=0.284 calls=1
Trigger for constraint extension_versions_org_id_organizations_id_fk on organizations: time=0.041 calls=1
Trigger for constraint extensions_org_id_organizations_id_fk on organizations: time=0.030 calls=1
Trigger for constraint billing_accounts_org_id_organizations_id_fk on organizations: time=0.051 calls=1
Trigger for constraint billing_events_org_id_organizations_id_fk on organizations: time=1.040 calls=1
Trigger for constraint billing_invoices_org_id_organizations_id_fk on organizations: time=0.129 calls=1
Trigger for constraint support_messages_org_id_organizations_id_fk on organizations: time=2.385 calls=1
Trigger for constraint support_tickets_org_id_organizations_id_fk on organizations: time=0.109 calls=1
Trigger for constraint org_exports_org_id_organizations_id_fk on organizations: time=0.044 calls=1
Trigger for constraint site_reviews_org_id_organizations_id_fk on organizations: time=0.196 calls=1
Trigger for constraint ai_run_calls_org_id_organizations_id_fk on organizations: time=19.948 calls=1
Trigger for constraint asset_versions_asset_id_assets_id_fk on assets: time=0.472 calls=54
Trigger for constraint site_reviews_revision_id_site_revisions_id_fk on site_revisions: time=59.480 calls=71
Trigger for constraint assets_site_id_sites_id_fk on sites: time=8.908 calls=6
Trigger for constraint business_facts_site_id_sites_id_fk on sites: time=0.327 calls=6
Trigger for constraint site_revisions_site_id_sites_id_fk on sites: time=0.121 calls=6
Trigger for constraint ai_runs_site_id_sites_id_fk on sites: time=0.342 calls=6
Trigger for constraint preview_shares_site_id_sites_id_fk on sites: time=0.115 calls=6
Trigger for constraint site_domains_site_id_sites_id_fk on sites: time=0.103 calls=6
Trigger for constraint site_publications_site_id_sites_id_fk on sites: time=0.108 calls=6
Trigger for constraint fact_syncs_site_id_sites_id_fk on sites: time=0.101 calls=6
Trigger for constraint form_deliveries_site_id_sites_id_fk on sites: time=0.655 calls=6
Trigger for constraint form_submissions_site_id_sites_id_fk on sites: time=0.673 calls=6
Trigger for constraint site_form_settings_site_id_sites_id_fk on sites: time=0.043 calls=6
Trigger for constraint site_analytics_daily_site_id_sites_id_fk on sites: time=0.377 calls=6
Trigger for constraint site_search_connections_site_id_sites_id_fk on sites: time=0.055 calls=6
Trigger for constraint site_search_daily_site_id_sites_id_fk on sites: time=0.241 calls=6
Trigger for constraint extension_deliveries_site_id_sites_id_fk on sites: time=0.538 calls=6
Trigger for constraint extension_installations_site_id_sites_id_fk on sites: time=0.081 calls=6
Trigger for constraint site_reviews_site_id_sites_id_fk on sites: time=0.141 calls=6
Trigger for constraint ai_run_calls_run_id_ai_runs_id_fk on ai_runs: time=1.893 calls=180
Trigger for constraint preview_share_codes_share_id_preview_shares_id_fk on preview_shares: time=0.178 calls=10
Trigger for constraint form_deliveries_submission_id_form_submissions_id_fk on form_submissions: time=4.916 calls=500
Trigger for constraint extension_deliveries_installation_id_extension_installations_id on extension_installations: time=44.798 calls=3
Trigger for constraint support_messages_ticket_id_support_tickets_id_fk on support_tickets: time=0.208 calls=10
Execution Time: 282.491 ms
asset_versions_org_id_organizations_id_fk: 6.548 ms, 1 calls
audit_events_org_id_organizations_id_fk: 11.63 ms, 1 calls
business_facts_org_id_organizations_id_fk: 3.407 ms, 1 calls
jobs_org_id_organizations_id_fk: 5.892 ms, 1 calls
preview_share_codes_org_id_organizations_id_fk: 2.717 ms, 1 calls
site_publications_org_id_organizations_id_fk: 9.268 ms, 1 calls
form_deliveries_org_id_organizations_id_fk: 30.625 ms, 1 calls
form_submissions_org_id_organizations_id_fk: 48.707 ms, 1 calls
extension_deliveries_org_id_organizations_id_fk: 20.109 ms, 1 calls
billing_events_org_id_organizations_id_fk: 1.215 ms, 1 calls
support_messages_org_id_organizations_id_fk: 2.976 ms, 1 calls
ai_run_calls_org_id_organizations_id_fk: 20.011 ms, 1 calls
site_reviews_revision_id_site_revisions_id_fk: 60.747 ms, 71 calls
assets_site_id_sites_id_fk: 8.354 ms, 6 calls
ai_run_calls_run_id_ai_runs_id_fk: 1.819 ms, 180 calls
form_deliveries_submission_id_form_submissions_id_fk: 4.008 ms, 500 calls
extension_deliveries_installation_id_extension_installations_id: 49.492 ms, 3 calls
```

```text
-- After
delete from "organizations" where "organizations"."id" = $1

Delete on organizations  (cost=0.27..8.31 rows=0 width=0) (actual time=0.058..0.058 rows=0 loops=1)
  Buffers: shared hit=3 read=2 written=1
  ->  Index Scan using organizations_pkey on organizations  (cost=0.27..8.31 rows=1 width=6) (actual time=0.034..0.035 rows=1 loops=1)
        Index Cond: (id = '042aec8b-8d22-4a46-8d42-8a16b50f640b'::uuid)
        Filter: ((COALESCE(current_setting('app.bypass_rls'::text, true), ''::text) = 'on'::text) OR (id = (NULLIF(current_setting('app.org_id'::text, true), ''::text))::uuid))
        Buffers: shared hit=1 read=2 written=1
Planning Time: 0.097 ms
Trigger for constraint asset_versions_org_id_organizations_id_fk on organizations: time=0.220 calls=1
Trigger for constraint assets_org_id_organizations_id_fk on organizations: time=0.141 calls=1
Trigger for constraint audit_events_org_id_organizations_id_fk on organizations: time=10.777 calls=1
Trigger for constraint business_facts_org_id_organizations_id_fk on organizations: time=2.750 calls=1
Trigger for constraint invitations_org_id_organizations_id_fk on organizations: time=0.062 calls=1
Trigger for constraint memberships_org_id_organizations_id_fk on organizations: time=0.069 calls=1
Trigger for constraint site_revisions_org_id_organizations_id_fk on organizations: time=0.509 calls=1
Trigger for constraint sites_org_id_organizations_id_fk on organizations: time=0.070 calls=1
Trigger for constraint jobs_org_id_organizations_id_fk on organizations: time=7.073 calls=1
Trigger for constraint ai_runs_org_id_organizations_id_fk on organizations: time=0.544 calls=1
Trigger for constraint preview_share_codes_org_id_organizations_id_fk on organizations: time=3.174 calls=1
Trigger for constraint preview_shares_org_id_organizations_id_fk on organizations: time=0.620 calls=1
Trigger for constraint site_domains_org_id_organizations_id_fk on organizations: time=0.188 calls=1
Trigger for constraint site_publications_org_id_organizations_id_fk on organizations: time=10.123 calls=1
Trigger for constraint fact_syncs_org_id_organizations_id_fk on organizations: time=0.616 calls=1
Trigger for constraint form_deliveries_org_id_organizations_id_fk on organizations: time=39.121 calls=1
Trigger for constraint form_submissions_org_id_organizations_id_fk on organizations: time=49.684 calls=1
Trigger for constraint site_form_settings_org_id_organizations_id_fk on organizations: time=0.172 calls=1
Trigger for constraint site_analytics_daily_org_id_organizations_id_fk on organizations: time=0.990 calls=1
Trigger for constraint site_search_connections_org_id_organizations_id_fk on organizations: time=0.104 calls=1
Trigger for constraint site_search_daily_org_id_organizations_id_fk on organizations: time=0.513 calls=1
Trigger for constraint extension_deliveries_org_id_organizations_id_fk on organizations: time=17.363 calls=1
Trigger for constraint extension_installations_org_id_organizations_id_fk on organizations: time=0.285 calls=1
Trigger for constraint extension_versions_org_id_organizations_id_fk on organizations: time=0.071 calls=1
Trigger for constraint extensions_org_id_organizations_id_fk on organizations: time=0.074 calls=1
Trigger for constraint billing_accounts_org_id_organizations_id_fk on organizations: time=0.118 calls=1
Trigger for constraint billing_events_org_id_organizations_id_fk on organizations: time=0.999 calls=1
Trigger for constraint billing_invoices_org_id_organizations_id_fk on organizations: time=0.123 calls=1
Trigger for constraint support_messages_org_id_organizations_id_fk on organizations: time=2.253 calls=1
Trigger for constraint support_tickets_org_id_organizations_id_fk on organizations: time=0.138 calls=1
Trigger for constraint org_exports_org_id_organizations_id_fk on organizations: time=0.046 calls=1
Trigger for constraint site_reviews_org_id_organizations_id_fk on organizations: time=0.154 calls=1
Trigger for constraint ai_run_calls_org_id_organizations_id_fk on organizations: time=18.695 calls=1
Trigger for constraint asset_versions_asset_id_assets_id_fk on assets: time=0.396 calls=54
Trigger for constraint site_reviews_revision_id_site_revisions_id_fk on site_revisions: time=0.393 calls=71
Trigger for constraint assets_site_id_sites_id_fk on sites: time=8.225 calls=6
Trigger for constraint business_facts_site_id_sites_id_fk on sites: time=0.243 calls=6
Trigger for constraint site_revisions_site_id_sites_id_fk on sites: time=0.129 calls=6
Trigger for constraint ai_runs_site_id_sites_id_fk on sites: time=0.216 calls=6
Trigger for constraint preview_shares_site_id_sites_id_fk on sites: time=0.076 calls=6
Trigger for constraint site_domains_site_id_sites_id_fk on sites: time=0.065 calls=6
Trigger for constraint site_publications_site_id_sites_id_fk on sites: time=0.079 calls=6
Trigger for constraint fact_syncs_site_id_sites_id_fk on sites: time=0.073 calls=6
Trigger for constraint form_deliveries_site_id_sites_id_fk on sites: time=0.554 calls=6
Trigger for constraint form_submissions_site_id_sites_id_fk on sites: time=0.516 calls=6
Trigger for constraint site_form_settings_site_id_sites_id_fk on sites: time=0.031 calls=6
Trigger for constraint site_analytics_daily_site_id_sites_id_fk on sites: time=0.232 calls=6
Trigger for constraint site_search_connections_site_id_sites_id_fk on sites: time=0.041 calls=6
Trigger for constraint site_search_daily_site_id_sites_id_fk on sites: time=0.148 calls=6
Trigger for constraint extension_deliveries_site_id_sites_id_fk on sites: time=0.470 calls=6
Trigger for constraint extension_installations_site_id_sites_id_fk on sites: time=0.067 calls=6
Trigger for constraint site_reviews_site_id_sites_id_fk on sites: time=0.096 calls=6
Trigger for constraint ai_run_calls_run_id_ai_runs_id_fk on ai_runs: time=1.885 calls=180
Trigger for constraint preview_share_codes_share_id_preview_shares_id_fk on preview_shares: time=0.150 calls=10
Trigger for constraint form_deliveries_submission_id_form_submissions_id_fk on form_submissions: time=4.219 calls=500
Trigger for constraint extension_deliveries_installation_id_extension_installations_id on extension_installations: time=0.436 calls=3
Trigger for constraint support_messages_ticket_id_support_tickets_id_fk on support_tickets: time=0.130 calls=10
Execution Time: 186.920 ms
audit_events_org_id_organizations_id_fk: 11.383 ms, 1 calls
business_facts_org_id_organizations_id_fk: 2.692 ms, 1 calls
jobs_org_id_organizations_id_fk: 6.519 ms, 1 calls
preview_share_codes_org_id_organizations_id_fk: 2.221 ms, 1 calls
site_publications_org_id_organizations_id_fk: 2.592 ms, 1 calls
form_deliveries_org_id_organizations_id_fk: 30.446 ms, 1 calls
form_submissions_org_id_organizations_id_fk: 41.99 ms, 1 calls
extension_deliveries_org_id_organizations_id_fk: 13.548 ms, 1 calls
support_messages_org_id_organizations_id_fk: 1.761 ms, 1 calls
ai_run_calls_org_id_organizations_id_fk: 11.245 ms, 1 calls
assets_site_id_sites_id_fk: 8.009 ms, 6 calls
ai_run_calls_run_id_ai_runs_id_fk: 1.352 ms, 180 calls
form_deliveries_submission_id_form_submissions_id_fk: 4.171 ms, 500 calls
```
