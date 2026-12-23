# 公開ページのブロック

ブロックは、公開ページの中に拡張の内容を表示する枠（iframe）です。manifest の `blocks` に書き、権限 `pages.embed` が必要です。

## 表示の流れ

1. サイトの担当者が制作スタジオで「拡張のブロックを追加」から置き、ブロックの設定と**代わりの表示**（見出し・文・リンク）を書きます。
2. 公開した HTML には、まず代わりの表示が入ります（JavaScript なし・検索エンジン向けにも読める本文）。
3. 配信のたびに、導入が有効・版が承認済み（停止されていない）・権限 `pages.embed` がある・導入中の版にそのブロックがあるときだけ、プラットフォームが枠を差し込みます。どれかが欠けると代わりの表示のままです。
4. 枠の URL は manifest の `blocks[].url` に `?vx=<署名した文脈>` を付けたものです。
5. 枠が読み込まれた（または画面に入った）ときから **10秒以内** に、枠の中から「表示できた」と知らせる必要があります。知らせがなければ、公開ページは枠を外して代わりの表示に戻します。

このため、拡張のサーバーが止まっても、公開ページは崩れずに代わりの表示で配信されます。

## 文脈（`?vx=`）を確かめる

文脈は拡張の秘密鍵で署名されています。表示の前に必ず確かめてください。

```ts
import { verifyBlockContext } from '@voxigon/extension-sdk';

const ctx = verifyBlockContext(process.env.EXTENSION_SECRET!, url.searchParams.get('vx'));
// ctx.installationId, ctx.siteId, ctx.blockId, ctx.sectionId, ctx.settings, ctx.issuedAt
```

- `settings` は導入の設定（secret を除く）とブロックの設定をまとめたものです。
- 公開ページはキャッシュされるため、文脈は日ごとに作り直されます。`verifyBlockContext` は既定で2日以内の署名を受け付けます。
- 署名が合わないときは表示せず（例 403）、「表示できた」と知らせないでください。公開ページは代わりの表示になります。

## 表示できたことを知らせる

枠の中のページで SDK のブラウザー向けの関数を使います（Node の機能を使わないので、esbuild などで1つのスクリプトにまとめられます）。

```ts
import { notifyBlockReady, resizeBlock } from '@voxigon/extension-sdk/browser';

notifyBlockReady({ height: document.body.scrollHeight }); // 表示できた（高さも合わせる）
resizeBlock(480); // 後から高さを変える（80〜2000px）
```

中身は `window.parent.postMessage({ type: 'voxigon:block-ready', height }, '*')` と `{ type: 'voxigon:block-resize', height }` です。公開ページは、読み込みの順番で合図を取りこぼさないよう、枠に `{ type: 'voxigon:block-hello' }` を送って問い合わせます。SDK の `notifyBlockReady()` は一度呼べば、この問い合わせに ready を送り直します。SDK を使わずにページを作る場合も、表示できた後に hello を受けたら ready を送り直してください。秘密の値はメッセージに入れないでください。

## 枠の中のページの決まり

- 枠は `sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"`・`referrerpolicy="no-referrer"`・`loading="lazy"` で開きます。トップのページを移動させることはできません。リンクは `target="_blank"` にしてください。
- 公開ページはどの独自ドメインにもなりうるため、応答に `X-Frame-Options` を付けず、`Content-Security-Policy: frame-ancestors *` などで枠に入れられるようにします。
- 公開ページの CSP の `frame-src` には、有効な導入のブロックのオリジンだけが入ります。ブロックの中から別のオリジンを枠で開くことは、そのページ（拡張のオリジン）の CSP の範囲で行えます。
- 幅は本文の幅に合わせます。高さの初期値は manifest の `height`（既定 320px）です。
- 読み込みを軽くし、文字は日本語で、色の対比・キーボード操作に配慮してください。訪問者の個人情報を集めるときは、manifest のプライバシーポリシーに書いてください。

## 代わりの表示

代わりの表示はサイトの担当者が書く内容です（例：「営業日はお電話でお問い合わせください」とリンク）。拡張の開発者は、ブロックの説明（`blocks[].description`）で何を書いておくとよいかを案内してください。公開前の検査は、代わりの表示が空のとき・拡張が導入されていない・無効・権限が足りない・ブロックがない・ブロックの設定が合わないときに警告します。AI による編集は拡張のブロックを追加・差し替えせず、代わりの表示の文だけを直せます。
