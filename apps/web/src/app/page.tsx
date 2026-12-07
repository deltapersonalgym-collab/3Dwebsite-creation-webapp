import { PRODUCT_NAME, PRODUCT_TAGLINE } from '@/lib/brand';

export default function HomePage() {
  return (
    <main style={{ maxWidth: 720, margin: '0 auto', padding: '64px 24px' }}>
      <h1 style={{ fontSize: 32, marginBottom: 8 }}>{PRODUCT_NAME}</h1>
      <p style={{ color: 'var(--color-muted)', marginTop: 0 }}>{PRODUCT_TAGLINE}</p>
      <p>
        稼働状態は <a href="/api/health">/api/health</a> で確認できます。
      </p>
    </main>
  );
}
