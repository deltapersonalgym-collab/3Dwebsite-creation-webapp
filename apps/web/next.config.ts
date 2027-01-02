import path from 'node:path';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: path.join(import.meta.dirname, '../../'),
  poweredByHeader: false,
  reactStrictMode: true,
  serverExternalPackages: ['pg'],
  // APP_BASE_URL is 127.0.0.1 locally; without this `next dev` serves pages that never hydrate
  allowedDevOrigins: ['127.0.0.1'],
};

export default nextConfig;
