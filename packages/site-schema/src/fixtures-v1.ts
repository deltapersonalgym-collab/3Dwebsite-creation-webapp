/**
 * スキーマ v1 で保存された実データの例（変更しない）。
 * v1 では scene.model が素材参照そのもので、端末別の配置（display）がなかった。
 * 新しい版を追加しても、このデータが読込・保存・再公開できることを試験で確かめる。
 */
export function lightingMakerFixtureV1(): Record<string, unknown> {
  return {
    schemaVersion: 1,
    meta: { name: 'ヒカリ照明（v1）', locale: 'ja-JP', timezone: 'Asia/Tokyo', currency: 'JPY' },
    theme: {
      colors: {
        primary: '#1f4fd6',
        secondary: '#0f172a',
        background: '#ffffff',
        surface: '#f4f5f7',
        text: '#111827',
        mutedText: '#4b5563',
      },
      typography: { headingFont: 'gothic', bodyFont: 'gothic', baseSize: 16 },
      radius: 8,
      spacing: 'regular',
    },
    navigation: {
      items: [
        { id: 'nav_home000001', label: 'トップ', pageId: 'pg_home000001' },
        { id: 'nav_prod000001', label: 'リングライト R1', pageId: 'pg_prod000001' },
      ],
    },
    pages: [
      {
        id: 'pg_home000001',
        slug: '',
        title: 'トップ',
        kind: 'home',
        sections: [
          { id: 'sec_hero000001', type: 'hero', props: { heading: 'ひかりを、かたちに。' } },
        ],
      },
      {
        id: 'pg_prod000001',
        slug: 'products/ring-light',
        title: 'リングライト R1',
        kind: 'product',
        scene: {
          id: 'scn_ring000001',
          preset: 'product_turntable',
          model: { assetId: '00000000-0000-4000-8000-0000000000a1', version: 2 },
          alt: 'リングライト R1 の3Dモデル',
          camera: { fov: 35, distance: 4, height: 1 },
          lighting: { preset: 'studio', intensity: 1.2 },
          motion: { autoRotate: true, rotateSpeed: 6, scrollLinked: false },
          background: { color: '#f5f5f4' },
        },
        sections: [{ id: 'sec_phero00001', type: 'hero', props: { heading: 'リングライト R1' } }],
      },
    ],
  };
}
