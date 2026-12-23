# manifest

拡張の名前・版・権限・イベント・ブロック・設定を書く JSON です。SDK の `validateManifest()`、または CLI `voxigon-ext validate <manifest.json>` で、提出前に確かめられます。提出の時点でも同じ検証をし、問題があれば場所（例 `blocks.0.url`）と理由を返します。

## 例

```json
{
  "manifestVersion": 1,
  "id": "example.business-calendar",
  "name": "営業カレンダー",
  "version": "1.1.0",
  "description": "営業日と休業日のカレンダーを公開ページに表示します。",
  "publisher": { "name": "サンプル提供者", "url": "https://example.com" },
  "engine": "^1.0.0",
  "permissions": ["site.read", "pages.embed", "facts.read"],
  "webhook": { "url": "https://calendar.example.com/hooks", "events": ["site.published"] },
  "settings": [
    {
      "key": "closedWeekdays",
      "label": "定休日",
      "type": "select",
      "options": [
        { "value": "sat_sun", "label": "土曜・日曜" },
        { "value": "sun", "label": "日曜" }
      ],
      "default": "sat_sun"
    },
    { "key": "apiKey", "label": "連携先の API キー", "type": "secret" }
  ],
  "blocks": [
    {
      "id": "calendar",
      "name": "営業カレンダー",
      "url": "https://calendar.example.com/blocks/calendar",
      "height": 360,
      "settings": [{ "key": "months", "label": "表示する月数", "type": "number", "min": 1, "max": 3, "default": 2 }]
    }
  ],
  "support": { "url": "https://example.com/support" },
  "privacyPolicyUrl": "https://example.com/privacy"
}
```

## 項目

| 項目               | 必須 | 内容                                                                                                   |
| ------------------ | ---- | ------------------------------------------------------------------------------------------------------ |
| `manifestVersion`  | ○    | `1`                                                                                                    |
| `id`               | ○    | 「提供者.名前」の形（小文字の英数字・`-`・`.`、64文字まで）。カタログ全体で一意。**登録後は変えられません** |
| `name`             | ○    | カタログ・管理画面に出す名前（60文字まで）                                                             |
| `version`          | ○    | `1.2.3` の形。提出のたびに今より新しい番号にする                                                       |
| `description`      | ○    | カタログに出す説明（500文字まで）                                                                      |
| `publisher`        | ○    | `name`（必須）、`url`（https）、`email`                                                                 |
| `engine`           | ○    | 対応する拡張 API の範囲（例 `^1.0.0`）。今の拡張 API は **1.0.0**                                      |
| `permissions`      |      | 求める権限（下の表）。既定は空                                                                         |
| `webhook`          |      | `url`（イベントの送り先）と `events`（受け取るサイトのイベント）。導入・更新・無効化・削除の知らせは `events` に書かなくても届きます |
| `blocks`           |      | 公開ページのブロック（10個まで）。[blocks.md](blocks.md)                                                |
| `settings`         |      | 導入するときにサイトの管理者が入力する設定（20項目まで）                                               |
| `support`          |      | `url`（https）、`email`。カタログに出します                                                            |
| `privacyPolicyUrl` |      | https の URL。カタログと同意の画面に出します。顧客のデータを扱う拡張は用意してください                 |

URL（`webhook.url`・`blocks[].url`）は `https://` が必要です。開発中の `http://localhost`・`http://127.0.0.1` は SDK の検証では通りますが、本番のプラットフォームは受け付けません。ユーザー名・パスワード付きの URL、プラットフォーム自身のホスト名、社内のアドレス（10.x など）も断ります。

## 権限

| 権限             | できること                                                                 | 必要な場面                                  |
| ---------------- | -------------------------------------------------------------------------- | ------------------------------------------- |
| `site.read`      | サイト名・公開URL・公開中のページの一覧を読む                              | `site.published` を受け取る、`GET /site`    |
| `facts.read`     | 確認済みの事業情報を読む                                                   | `GET /facts`                                |
| `facts.write`    | 事業情報を「未確認」として登録・更新する（担当者が確認するまで公開されない） | `PUT /facts/{key}`                          |
| `forms.read`     | フォームの受信内容（**個人情報を含む**）を読む                             | `form.submitted` を受け取る、`GET /form-submissions` |
| `analytics.read` | 日・ページ・流入元ごとの閲覧数を読む（個人を特定する情報は含まない）       | `GET /analytics`                            |
| `pages.embed`    | 公開ページにブロックを表示する                                             | `blocks` を持つとき                         |
| `pages.measure`  | 同意した訪問者にだけ計測タグを読み込む                                     | **公式の拡張だけ**（提出すると断られます）  |

求める権限は最小限にしてください。権限は導入するときにサイトの管理者が一覧で確認して同意します。新しい版で権限が増えると、サイトの管理者が改めて同意するまでその版には更新されません。

## 設定の項目（`settings`・`blocks[].settings`）

| 項目        | 内容                                                                                 |
| ----------- | ------------------------------------------------------------------------------------ |
| `key`       | 英字で始まる40文字以内の英数字と `_`。同じ一覧の中で重複しない                        |
| `label`     | 入力欄の名前（60文字まで）                                                           |
| `type`      | `text`・`textarea`・`number`・`boolean`・`select`・`url`・`secret`                    |
| `required`  | 必須か                                                                               |
| `help`      | 入力欄の下の説明（200文字まで）                                                      |
| `default`   | 既定値                                                                               |
| `options`   | `select` の選択肢（`value`・`label`。`select` 以外では使えない）                     |
| `maxLength` | 文字数の上限（`text` は既定200、`textarea` は既定1000）                               |
| `min`・`max` | `number` の範囲                                                                     |

- `secret` は暗号化して保存し、管理画面にも値を表示しません。拡張は API の `GET /installation` でだけ受け取れます。イベントの `settings` とブロックの文脈には入りません。
- **ブロックの設定（`blocks[].settings`）に `secret` は使えません**（公開ページの枠の URL に入るため）。
- 導入の設定とブロックの設定は、ブロックの文脈では1つにまとめて渡します（同じ `key` はブロックの設定が優先）。

## 互換範囲（`engine`）

プラットフォームの拡張 API には版があり（今は 1.0.0）、互換性を壊す変更では大きい番号（2.0.0）を上げます。`engine` に `^1.0.0` と書いた拡張は 1.x のプラットフォームで動きます。

- 提出の時点で、今のプラットフォームと互換ではない `engine`（例 `^2.0.0`）は `incompatible_engine` で断られます。
- プラットフォームが新しい大きい版になったとき、互換ではなくなった版はカタログに出なくなり、新しく導入できなくなります。
