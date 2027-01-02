import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: 'launch.spec.ts',
  outputDir: `${process.env.REHEARSAL_DIR}/results`,
  workers: 1,
  timeout: 180_000,
  expect: { timeout: 15_000 },
  reporter: [['list', { printSteps: true }]],
  use: {
    baseURL: 'https://staging.voxigon.test',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    // The certificates are real for the app, which trusts the authority of the rehearsal. The browser does not know it
    ignoreHTTPSErrors: true,
    launchOptions: {
      args: [
        '--no-proxy-server',
        '--host-resolver-rules=MAP *.test 203.0.113.10, MAP *.example.net 203.0.113.10',
      ],
    },
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
    viewport: { width: 1440, height: 900 },
  },
});
