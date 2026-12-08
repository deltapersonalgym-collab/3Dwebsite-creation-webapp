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
  "commit": "edc3c74",
  "measuredAt": "2026-12-08T07:55:39.323Z"
}
```

## 1. 単独（各5回）

| サイト | LCP 中央値 | CLS 中央値 | FCP 中央値 | TTFB 中央値 | 3D 表示まで（中央値） | 転送量（中央値） | LCP の要素 | 各回の LCP（ms） | 各回の CLS |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 照明メーカー（商品回転） | 1580ms | 0 | 1340ms | 564ms | 4471ms（ready） | 1098KB | img (63fd6cc85db0777feaa43fbb4f7dc45a11257e951f7d73982c43efd2c48059fd-w800.jpg) | 1572 / 1580 / 1572 / 1580 / 1608 | 0 / 0 / 0 / 0 / 0 |
| 設備工事（スクロール解説） | 1560ms | 0 | 1348ms | 564ms | 4525ms（ready） | 665KB | img (baccf23de801bc486ef5d828a01f9b8848fb664ca9468c6696d5e436bd3faf9f-w800.jpg) | 1560 / 1556 / 1552 / 1576 / 1580 | 0 / 0 / 0 / 0 / 0 |
| 家具のショールーム（空間展示） | 1592ms | 0.0279 | 1340ms | 564ms | 4371ms（ready） | 1098KB | img (63fd6cc85db0777feaa43fbb4f7dc45a11257e951f7d73982c43efd2c48059fd-w800.jpg) | 1592 / 1604 / 1572 / 1592 / 1592 | 0.0279 / 0.0279 / 0.0279 / 0.0279 / 0.0279 |

## 2. 公開閲覧と AI の編集を並行（各5回）

| サイト | LCP 中央値 | CLS 中央値 | FCP 中央値 | TTFB 中央値 | 3D 表示まで（中央値） | 転送量（中央値） | LCP の要素 | 各回の LCP（ms） | 各回の CLS |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 照明メーカー（商品回転） | 1592ms | 0 | 1396ms | 564ms | 4574ms（ready） | 1098KB | img (63fd6cc85db0777feaa43fbb4f7dc45a11257e951f7d73982c43efd2c48059fd-w800.jpg) | 1648 / 1580 / 1596 / 1588 / 1592 | 0 / 0 / 0 / 0 / 0 |
| 設備工事（スクロール解説） | 1584ms | 0 | 1348ms | 566ms | 4545ms（ready） | 665KB | img (baccf23de801bc486ef5d828a01f9b8848fb664ca9468c6696d5e436bd3faf9f-w800.jpg) | 1572 / 1584 / 1600 / 1604 / 1572 | 0 / 0 / 0 / 0 / 0 |
| 家具のショールーム（空間展示） | 1604ms | 0.0279 | 1404ms | 564ms | 4455ms（ready） | 1098KB | img (63fd6cc85db0777feaa43fbb4f7dc45a11257e951f7d73982c43efd2c48059fd-w800.jpg) | 1608 / 1600 / 1604 / 1604 / 1608 | 0.0279 / 0.0279 / 0.0279 / 0.0279 / 0.0279 |

並行の負荷：
```json
{
  "visitors": {
    "visitors": 8,
    "pages": 21861,
    "htmlP50Ms": 6,
    "htmlP95Ms": 18,
    "files": 65592,
    "fileP95Ms": 41,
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
    "medianMs": 1240,
    "p95Ms": 1402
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
      "ms": 5518
    },
    {
      "status": "failed",
      "code": "ai_unavailable",
      "ms": 5516
    }
  ],
  "publicPages": {
    "product": {
      "status": 200,
      "ms": 5
    },
    "explainer": {
      "status": 200,
      "ms": 4
    },
    "exhibit": {
      "status": 200,
      "ms": 4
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
| 照明メーカー（商品回転） | 3D モデル | fallback | 1592ms | 0 | 1 |
| 照明メーカー（商品回転） | 素材すべて | fallback | 1352ms | 0 | 4 |
| 設備工事（スクロール解説） | 3D モデル | fallback | 1556ms | 0 | 1 |
| 設備工事（スクロール解説） | 素材すべて | fallback | 1336ms | 0 | 4 |
| 家具のショールーム（空間展示） | 3D モデル | fallback | 1576ms | 0.0557 | 1 |
| 家具のショールーム（空間展示） | 素材すべて | fallback | 1332ms | 0.0557 | 4 |
