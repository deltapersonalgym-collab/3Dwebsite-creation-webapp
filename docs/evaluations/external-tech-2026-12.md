# 外部の技術・資料の評価（voxigon の追加実装、2026-12-08 時点）

管理画面（制作スタジオ）に取り入れるか、参考にとどめるかの記録。取得はすべて 2026-12-08。npm の値は `npm view`／`npm pack`（実行はしていない）、Web は公開ページの閲覧による。確認できなかった点は「未確認」と書く。

**前提**：顧客の公開サイトは静的な HTML と小さな three.js の実行ファイルだけで配信する。管理画面のライブラリ（UI 部品・状態管理・SDK）は公開サイトに入れない（`e2e/visual-editor.spec.ts` で公開 HTML に管理画面の印・CSS が含まれないことを確かめる）。

## 1. Base44 JavaScript SDK — 参考のみ（採用しない）

| 項目 | 内容 |
|---|---|
| URL | https://github.com/base44/javascript-sdk（`packages/sdk`・`packages/platform` の monorepo。GitHub の Release はなし） |
| パッケージ・版 | `@base44/sdk` 0.8.64（2026-11-29 公開、87版）。`@base44/platform` 0.7.0 |
| ライセンス | MIT（tarball の LICENSE と npm のメタデータ） |
| 依存 | `axios`、`socket.io-client`、`partysocket`、`uuid`（実行時）。展開後 約467KB |
| 主な機能 | entities（一覧・作成・更新・購読）、auth（メール・OTP・SSO・招待）、integrations（`InvokeLLM`・画像生成・ファイル・メール）、functions、agents、ai-gateway、connectors、payments、analytics など |
| 外部依存 | 既定の接続先は `https://base44.app`（`/api/apps/{appId}/…`、socket.io のリアルタイム）。トークンを URL から読み localStorage に保存。サービス権限は「Base44 がホストするバックエンドの関数でのみ」と README に記載。自前で運用できる Base44 のバックエンドは見つからない（未確認） |
| 判断 | **採用しない（参考のみ）**。Base44 のホスト型 API の薄いクライアントで、組み込むとその事業者に依存する。voxigon の DB・認証・権限（RLS）・AI の経路と重複する。API の形（`entities.<Name>.list/create/subscribe`、利用者とサービス権限のクライアントの分離）は外部向け API・拡張 SDK の設計の参考にする |

## 2. Webflow の公開サンプル（webflow-examples） — 画面・データの考え方の参考のみ

https://github.com/orgs/webflow-examples/repositories（公開 103 件）。ライセンスは一覧で見えたものだけ記載（多くは MIT）。

| リポジトリ | 内容 | 必要な Webflow の API・鍵 | 判断 |
|---|---|---|---|
| cms-version-history-app（MIT） | CMS の変更を Webhook で控え、編集のまとまり・名前付きの区切り・語単位の差分・「下書きとして復元」・削除した項目の復元・重複を防ぐ Webhook の受け箱 | サイトの API トークン、サイト ID ほか | **考え方を参考**：voxigon の版の履歴・差分・復元・取り消しと対応する。コードは Webflow Cloud・D1・R2 に依存するため使わない |
| cms-examples | CMS のデータを読む・書くアプリ（Express＋React、OAuth） | アプリの Client ID/Secret、`sites:read`・`cms:read`・`cms:write` | **権限の切り方を参考**（拡張の権限 `site.read` 等と同じ考え方）。コードは使わない |
| code-components-examples（MIT） | React の部品を Designer に持ち込む（DevLink）。部品が props の型を宣言し、編集画面の右の設定を自動で作る | `@webflow/webflow-cli`・`@webflow/react`、ワークスペースの API トークン | **画面の考え方を参考**：部品の型から右の設定欄を作る（voxigon の SectionEditor の項目定義と同じ方向）。コードは使わない |
| Localization-Examples | 主の言語と副の言語、ページの文章・SEO・CMS 項目を言語ごとに持つ（2024 年時点、文章とリッチテキストのみ） | `webflow-api`（beta）、API トークン | **データの考え方を参考**：voxigon は安定 ID＋項目のパスで訳を持つ（`translations`）。コードは古く使わない |
| de-examples-tester | Designer API を試す拡張（React＋Vite） | Designer の中で動く（鍵は未確認） | 参考のみ（扱う操作の範囲は未確認） |

## 3. Blueprint（Palantir） — 部品は採用せず、作法だけ取り入れる

| パッケージ | 版・公開日 | ライセンス | React | 大きさ |
|---|---|---|---|---|
| `@blueprintjs/core` | 6.24.0（2026-12-04） | Apache-2.0 | peer `18 \|\| 19`（React 19 は 6.16.0／2026-06 から） | JS 約299KB（min）／約96KB（gzip、bundlephobia）。`blueprint.css` 約588KB（gzip 約58KB） |
| `@blueprintjs/select` | 6.4.6 | Apache-2.0 | `18 \|\| 19` | 未確認（bundlephobia が 429） |
| `@blueprintjs/icons` | 6.17.0 | Apache-2.0 | `18 \|\| 19` | 展開後 約44MB（動的 import で分割） |

- **CSS の衝突**：部品のクラスは `bp6-` だが、`blueprint.css` に接頭辞のない全体の規則がある（`html{box-sizing}`・`body{font-size:14px…}`・`p`・`a{color}`・全体の `:focus{outline}` など）。管理画面の `admin.css`・`studio.css` と衝突する。
- **IME**：6.24.0 のソースで、`EditableText`・`TagInput` は変換中（`isComposing`）の Enter/Escape を無視し、`InputGroup`・`TextArea` は `asyncControl`（既定は無効）で変換中の値をためる。IME の不具合の報告（#7021・#7024・#7028・#4266 など）はいずれも閉じている。
- **フォーカス**：`FocusStyleManager.onlyShowFocusOnTabs()` を明示的に呼ぶ必要がある。
- **判断**：**採用しない（作法だけ取り入れる）**。JS 約96KB＋CSS 約58KB（gzip）の追加、接頭辞のない全体の CSS、自前の制作スタジオの部品との重複のため。取り入れた作法：変換中の Enter・自動保存の抑止（`Canvas.tsx` の `isComposing`／keyCode 229 の判定）、キーボードでのフォーカス表示（`:focus-visible`）。将来採用する場合は制作スタジオの画面だけで読み込み、CSS の衝突の試験を足す。公開サイトには構造上入らない。

## 4. Palantir Foundry Workshop（公開の文書） — 画面構成の参考（見た目は写さない）

| 考え方 | 文書にあること | URL |
|---|---|---|
| 構成 | ヘッダー、ページごとのキャンバス、入れ子のセクション（列・行・タブ・流し込み・ツールバー）、左右のドロワーと中央のモーダル | https://www.palantir.com/docs/foundry/workshop/concepts-layouts/ |
| 選択の同期 | 左の Layout パネルでも、キャンバスの要素でも選べる。ページは左のパネルから追加 | 同上 |
| 右の設定 | 部品を選ぶと右に設定（Setup・Metadata・Display のタブ） | https://www.palantir.com/docs/foundry/workshop/concepts-widgets/ |
| 保存と公開 | 保存で版を作る。「保存したら自動で公開」の切り替え、版の差分、古い版を最新として戻す | https://www.palantir.com/docs/foundry/workshop/versions/ |

voxigon に取り入れたこと（考え方のみ）：左の構成（ページ・レイヤー）とキャンバスの選択の双方向の同期、選んだ部品の設定を右に出す、保存（版）と公開の分離、版の差分と復元。

## 5. 3D サイトの表現例（sankoudesign.com の 3DCG カテゴリ） — 未確認

https://sankoudesign.com/category/3dcg/ は、この作業環境（クラウドのコンテナ）からの閲覧がボット対策で拒否された（HTTP 403）。拒否を回避する操作はしていない。**3 サイト以上の PC・スマホでの観察は未実施**。製品責任者またはブランド担当がブラウザで閲覧し、観察を記録する必要がある（D-04 のレビューと同時に行うとよい）。

今回の構図の改善（`apps/web/src/site-renderer/site.css`・`SitePage.tsx`）は、上の観察に基づくものではなく、次の自前の原則による：スマホの最初の画面（幅390px・高さ844px）に「主役のビジュアル・短い見出し・行動ボタン」を入れる／3 系統を色違いではなく構図で分ける（商品回転＝横並び・スマホはビジュアルが先、スクロール解説＝見出しの後に固定の3Dと段階、空間展示＝入口の看板の下に横長の展示空間）。

## 6. 「Base44・Webflow を超える」ことの示し方

同じ作業での比較（競合の製品で同じ課題を測ること）は、この環境では競合のアカウント・ログインがないため実施していない（未確認）。速さ・品質で競合を上回るという主張はしない。voxigon で実測した 3 つの体験（証跡 `docs/evidence/VX-voxigon.md`）：

1. **キャンバスで直接直す**：見出しのダブルクリックで1文字直す・CTA のドラッグで並べ替える。AI を呼ばない（AI への送信 0 回）。1 回のドラッグ＝1つの版。
2. **部品を選んで AI に頼む**：3D を選び「回転だけ半分に」。変更前後を見てから適用・破棄。変わるのは選んだ部品の許可された項目だけ（範囲外の変更 0 件）。待つ間の手の変更は消えず、後で手を入れた項目への古い提案は適用しない。
3. **多言語**：日本語の画面から「韓国語版の見出しだけ短くして」。説明は日本語、提案は韓国語、変わるのは韓国語の訳だけ。言語ごとに公開し、URL・hreflang・サイトマップが公開の状態に一致する。

同じ課題での比較の手順案：同じ 3 業種の依頼文で、(a) 初回プレビューまでの時間、(b) 見出し1か所の修正の操作数と時間、(c) 3D の回転だけを変える操作、(d) 韓国語版の見出しだけを直す操作、を各製品で 5 回ずつ測る。競合の利用規約で計測・公表が許されるかを製品責任者が確認してから行う。
