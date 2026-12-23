# サンプル拡張：営業カレンダー

公開ページに営業日・休業日のカレンダーを出す拡張です。[拡張の開発ガイド](../../docs/extensions/README.md)の手順で、登録・審査・導入・更新・停止・復旧を試せます。

| 版    | 内容                                                           | 権限                                   |
| ----- | -------------------------------------------------------------- | -------------------------------------- |
| 1.0.0 | カレンダーのブロック、公開されたらサイト名・公開ページを読む    | `site.read`・`pages.embed`             |
| 1.1.0 | 確認済みの事業情報の「営業時間」をカレンダーの下に出す          | 上に加えて `facts.read`                |

```bash
# manifest（--public-url は拡張のサーバーを置く URL）
pnpm --filter @voxigon/sample-extension manifest -- --public-url http://127.0.0.1:4020 --version 1.0.0

# 起動（秘密鍵は登録したときに一度だけ表示される vxs_…）
VOXIGON_BASE_URL=http://127.0.0.1:3000 EXTENSION_SECRET=vxs_… pnpm --filter @voxigon/sample-extension start

# 試験
pnpm --filter @voxigon/sample-extension test
```

| ファイル                | 内容                                                                     |
| ----------------------- | ------------------------------------------------------------------------ |
| `src/manifest.ts`       | manifest（版ごとの権限）                                                 |
| `src/app.ts`            | イベントの受け取り（署名・重複除去・送り直し）、ブロック、API の呼び出し  |
| `src/block-client.ts`   | 枠の中で表示できたことと高さを知らせる（SDK のブラウザー向けの関数）     |
| `src/calendar.ts`       | カレンダーの描画                                                         |
| `src/store.ts`          | 導入ごとの状態（削除の知らせで消す）                                     |

本番で使うときは、`DATA_FILE` の代わりに自社のデータベースを使い、`/status` を外すか `STATUS_TOKEN` を秘密の保存場所から渡してください。
