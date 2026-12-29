import { defineConfig } from '@playwright/test'

const live = process.env.LIVE_URL
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  workers: process.env.CI ? 2 : 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: live ?? 'http://localhost:4173/',
    locale: 'zh-CN',
    launchOptions: { executablePath: process.env.CHROMIUM || undefined, args: ['--no-sandbox'] },
    trace: 'retain-on-failure',
  },
  webServer: live ? undefined : { command: 'npx vite preview --port 4173 --strictPort', url: 'http://localhost:4173/', reuseExistingServer: true },
})
