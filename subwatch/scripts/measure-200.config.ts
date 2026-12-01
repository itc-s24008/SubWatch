// 成功基準④⑤のローカルの測定（tests/e2e/measure-200.spec.ts）を、起動済みのサーバーに向けて動かすための Playwright の設定
// playwright.config.ts（共通ファイル）は Emulator と next dev を自分で起動するので、本番ビルド（next start）で測るときはこちらを使う。
// Emulator（auth・firestore）と next start（3100）は、先に起動しておく（手順は docs/成功基準④⑤の測定（ローカル）.md）
//
//   subwatch/ で：MEASURE_200=1 npx playwright test --config scripts/measure-200.config.ts
//   起動先を変えるとき：MEASURE_BASE_URL=http://127.0.0.1:3100（既定）
import { defineConfig, devices } from '@playwright/test';
import '../tests/env';

export default defineConfig({
  testDir: '../tests/e2e',
  testMatch: 'measure-200.spec.ts',
  timeout: 600_000,
  expect: { timeout: 60_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  globalSetup: '../tests/e2e/global-setup.ts',
  use: {
    baseURL: process.env.MEASURE_BASE_URL || 'http://127.0.0.1:3100',
    trace: 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
