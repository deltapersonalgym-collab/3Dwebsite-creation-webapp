# R11 性能の計測結果

```json
{
  "device": {
    "width": 412,
    "height": 823,
    "deviceScaleFactor": 1.75,
    "isMobile": true,
    "hasTouch": true
  },
  "network": {
    "latencyMs": 562.5,
    "downloadKbps": 1474.56,
    "uploadKbps": 675
  },
  "cpuSlowdown": 4,
  "cache": "毎回新しいブラウザの文脈（キャッシュ・Cookie なし）",
  "wait": "読み込みの完了の後、通信が2秒止まるまで（最大90秒）",
  "runs": 5,
  "browser": "Chromium 158.0.8127.88",
  "server": "pnpm build の本番ビルド（Next standalone・ワーカー）を手元で起動。TLS・CDN なし（遅延は上の抑制で付ける）",
  "commit": "5cd5bae",
  "measuredAt": "2026-12-09T09:54:38.425Z"
}
```

## 1. 単独（各5回）

| サイト | LCP 中央値 | CLS 中央値 | FCP 中央値 | TTFB 中央値 | 3D 表示まで（中央値） | 転送量（中央値） | LCP の要素 | 各回の LCP（ms） | 各回の CLS |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 照明メーカー（商品回転） | 1600ms | 0 | 1416ms | 564ms | 4693ms（ready） | 1100KB | img (63fd6cc85db0777feaa43fbb4f7dc45a11257e951f7d73982c43efd2c48059fd-w800.jpg) | 1616 / 1592 / 1592 / 1600 / 1608 | 0 / 0 / 0 / 0 / 0 |
| 設備工事（スクロール解説） | 1592ms | 0 | 1436ms | 564ms | 4640ms（ready） | 632KB | img (baccf23de801bc486ef5d828a01f9b8848fb664ca9468c6696d5e436bd3faf9f-w800.jpg) | 1592 / 1600 / 1596 / 1584 / 1576 | 0 / 0 / 0 / 0 / 0 |
| 家具のショールーム（空間展示） | 1604ms | 0 | 1420ms | 565ms | 4603ms（ready） | 1100KB | img (63fd6cc85db0777feaa43fbb4f7dc45a11257e951f7d73982c43efd2c48059fd-w800.jpg) | 1592 / 1604 / 1600 / 1620 / 1604 | 0 / 0 / 0 / 0 / 0 |

## 2. 公開閲覧と AI の編集を並行（各5回）

| サイト | LCP 中央値 | CLS 中央値 | FCP 中央値 | TTFB 中央値 | 3D 表示まで（中央値） | 転送量（中央値） | LCP の要素 | 各回の LCP（ms） | 各回の CLS |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 照明メーカー（商品回転） | 1628ms | 0 | 1408ms | 564ms | 4844ms（ready） | 1100KB | img (63fd6cc85db0777feaa43fbb4f7dc45a11257e951f7d73982c43efd2c48059fd-w800.jpg) | 1612 / 1608 / 1652 / 1664 / 1628 | 0 / 0 / 0 / 0 / 0 |
| 設備工事（スクロール解説） | 1608ms | 0 | 1452ms | 566ms | 4807ms（ready） | 632KB | img (baccf23de801bc486ef5d828a01f9b8848fb664ca9468c6696d5e436bd3faf9f-w800.jpg) | 1608 / 1636 / 1588 / 1588 / 1620 | 0 / 0 / 0 / 0 / 0 |
| 家具のショールーム（空間展示） | 1628ms | 0 | 1464ms | 565ms | 4604ms（ready） | 1100KB | img (63fd6cc85db0777feaa43fbb4f7dc45a11257e951f7d73982c43efd2c48059fd-w800.jpg) | 1628 / 1644 / 1596 / 1628 / 1636 | 0 / 0 / 0 / 0 / 0 |

並行の負荷：
```json
{
  "visitors": {
    "visitors": 8,
    "pages": 16868,
    "htmlP50Ms": 8,
    "htmlP95Ms": 24,
    "files": 50612,
    "fileP95Ms": 55,
    "errors": []
  },
  "ai": {
    "editors": 2,
    "thinkMs": 5000,
    "runs": 54,
    "succeeded": 54,
    "statuses": [
      "succeeded"
    ],
    "medianMs": 1341,
    "p95Ms": 1669
  }
}
```

## 3. 推論の停止

```json
{
  "aiRuns": [
    {
      "status": "failed",
      "code": "ai_unavailable",
      "ms": 6137
    },
    {
      "status": "failed",
      "code": "ai_unavailable",
      "ms": 6138
    }
  ],
  "publicPages": {
    "product": {
      "status": 200,
      "ms": 9
    },
    "explainer": {
      "status": 200,
      "ms": 8
    },
    "exhibit": {
      "status": 200,
      "ms": 10
    }
  },
  "formStored": 1,
  "manualEdit": "保存できた",
  "operatorMail": {
    "subject": "［運営・障害］推論サーバーに接続できず、AI の依頼が失敗しています",
    "count": 1
  }
}
```

## 4. 素材の読み込みの失敗

| サイト | 失敗させたもの | 3D の状態 | LCP | CLS | 失敗した通信 |
| --- | --- | --- | --- | --- | --- |
| 照明メーカー（商品回転） | 3D モデル | fallback | 1612ms | 0 | 1 |
| 照明メーカー（商品回転） | 素材すべて | fallback | 1428ms | 0 | 4 |
| 設備工事（スクロール解説） | 3D モデル | fallback | 1592ms | 0 | 1 |
| 設備工事（スクロール解説） | 素材すべて | fallback | 1408ms | 0 | 4 |
| 家具のショールーム（空間展示） | 3D モデル | fallback | 1600ms | 0 | 1 |
| 家具のショールーム（空間展示） | 素材すべて | fallback | 1412ms | 0 | 4 |
