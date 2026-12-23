# イベントと API

## イベントの受け取り

プラットフォームは、manifest の `webhook.url` に JSON を POST します。

| ヘッダー              | 内容                                                                    |
| --------------------- | ----------------------------------------------------------------------- |
| `X-Voxigon-Signature`   | `t=<UNIX秒>,v1=<HMAC-SHA256(秘密鍵, "<t>.<本文>") の16進>`              |
| `X-Voxigon-Event`       | イベントの種類（例 `site.published`）                                   |
| `X-Voxigon-Delivery`    | 配送の ID（送り直しごとに同じ）                                          |
| `Idempotency-Key`     | イベントの `id` と同じ値                                                 |

### 署名を確かめる

本文は **JSON として読む前の文字列のまま** 検証します。

```ts
import { verifyWebhook, SignatureError } from '@voxigon/extension-sdk';

const event = verifyWebhook(process.env.EXTENSION_SECRET!, rawBody, req.headers);
// 署名がない・一致しない・5分より古いときは SignatureError（401 を返す）
```

ほかの言語では、`t` と `v1` を取り出し、`HMAC-SHA256(秘密鍵, t + "." + 本文)` の16進と `v1` を時間一定の比較で照合し、`t` が現在から300秒以内かを確かめてください。

### 応答と送り直し

- 処理できたら **2xx** を10秒以内に返します。時間のかかる処理は受け取りを記録してから後で行ってください。
- 5xx・408・429・通信の失敗・10秒の無応答は、間隔をあけて**最大8回まで**送ります（1秒・2秒・4秒…最大5分の間隔）。4xx（408・429 以外）は送り直しません。
- 同じイベントは送り直しで**複数回届くことがあります**。イベントの `id` で重複を除いてください。
- 送り直しでも届かなかった配送は、サイトの拡張の画面に「失敗」と表示され、サイトの管理者が「送り直す」を押せます（同じ `id` で届きます）。開発者は「拡張の開発」画面で直近7日の配送の件数と直近の失敗を確かめられます。
- 順番は保証しません。`createdAt` と導入の状態（`GET /installation`）で判断してください。

### イベントの種類

共通の形：

```json
{
  "id": "evt_…",
  "type": "site.published",
  "createdAt": "2026-12-08T03:00:00.000Z",
  "apiVersion": "1.0.0",
  "extensionId": "example.business-calendar",
  "installationId": "…",
  "siteId": "…",
  "data": { }
}
```

| 種類                     | 届くとき                          | `data`                                                                                |
| ------------------------ | --------------------------------- | ------------------------------------------------------------------------------------- |
| `installation.created`   | 導入された                        | `version`・`permissions`・`settings`（secret を除く）・`status`                         |
| `installation.updated`   | 版・権限・設定が変わった（前の版へ戻したときも） | 上と同じ＋`previousVersion`                                          |
| `installation.disabled`  | サイトの管理者が無効にした        | 上と同じ                                                                              |
| `installation.enabled`   | 有効に戻した                      | 上と同じ                                                                              |
| `installation.deleted`   | 削除された                        | `{}`。**保存した顧客のデータを消してください**                                        |
| `site.published`         | サイトが公開された（`site.read`）  | `publicationId`・`number`・`url`・`publishedAt`・`pages`（`path`・`title`・`url`）     |
| `form.submitted`         | フォームを受信した（`forms.read`） | `submissionId`・`formId`・`formHeading`・`purpose`・`pagePath`・`fields`・`submittedAt` |

`installation.*` は manifest の `events` に書かなくても届き、導入が無効の間も届きます。`site.published`・`form.submitted` は manifest の `events` に書き、必要な権限があり、導入が有効で、サイトがアーカイブされていないときだけ届きます。運営者が版を停止している間は、どのイベントも送りません。

## 拡張 API

受け口は `<プラットフォームの URL>/api/ext/v1` です（「拡張の開発」画面に表示されます）。

### アクセスの鍵

```
POST /api/ext/v1/token
Authorization: Basic base64("<manifest の id>:<秘密鍵>")
Content-Type: application/json

{ "installationId": "…" }
```

→ `{ "accessToken": "vxa_…", "expiresAt": "…", "permissions": [ … ] }`。有効期限は1時間です。以後の呼び出しは `Authorization: Bearer vxa_…` を付けます。SDK の `ExtensionClient` は鍵の発行・期限前の取り直し・401 での1回の取り直しを行います。

```ts
import { ExtensionClient } from '@voxigon/extension-sdk';

const client = new ExtensionClient({
  baseUrl: process.env.VOXIGON_BASE_URL!,
  extensionId: 'example.business-calendar',
  secret: process.env.EXTENSION_SECRET!,
  installationId: event.installationId,
});
const site = await client.getSite();
```

### 呼び出し

| メソッドと経路                       | 権限              | 内容                                                                    |
| ------------------------------------ | ----------------- | ----------------------------------------------------------------------- |
| `GET /installation`                  | なし              | 版・状態・権限・設定（**secret の項目もここでだけ**受け取れる）         |
| `GET /site`                          | `site.read`       | `id`・`name`・`url`・`publishedAt`・`pages`                              |
| `GET /facts`                         | `facts.read`      | 確認済みの事業情報（`key`・`label`・`value`・`status`・`updatedAt`）     |
| `PUT /facts/{key}`                   | `facts.write`     | 本文 `{ "label", "value" }`。「未確認」として登録・更新                  |
| `GET /form-submissions`              | `forms.read`      | `since`・`before`（ISO 日時）、`limit`（100まで）。新しい順             |
| `GET /analytics?days=28`             | `analytics.read`  | 日（日本時間）・ページ・流入元ごとの閲覧数（`days` は90まで）           |

### 失敗

失敗は `{ "error": { "code", "message" } }` で返します。

| 状態 | `code`                   | 意味と対応                                                         |
| ---- | ------------------------ | ------------------------------------------------------------------ |
| 401  | `invalid_client`         | id か秘密鍵が違う（作り直した後の古い鍵など）                      |
| 401  | `unauthorized`・`token_expired` | アクセスの鍵がない・正しくない・期限切れ。取り直す            |
| 401  | `installation_deleted`   | 導入は削除された。データを消す                                     |
| 403  | `permission_denied`      | その権限に同意されていない                                         |
| 403  | `installation_disabled`  | サイトの管理者が無効にしている                                     |
| 403  | `version_suspended`      | 運営者がこの版を停止している                                       |
| 404  | `not_found`              | 導入がない・別の拡張の導入                                         |
| 409  | `site_archived`          | サイトはアーカイブ中。読めるが、事業情報は登録・更新できない       |
| 429  | `rate_limited`           | 回数の上限（導入ごとに1分600回、鍵の発行は拡張ごとに1分300回・接続元ごとに1分600回）。`Retry-After` 秒待つ |

拡張が読めるのは、**その導入のサイトのデータだけ**です。別のサイト・別の組織のデータには、権限があっても届きません。
