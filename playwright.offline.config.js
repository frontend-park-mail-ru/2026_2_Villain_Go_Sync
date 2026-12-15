import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  testMatch: 'offline.production.js',
  use: { baseURL: 'http://localhost:8002', channel: process.env.PLAYWRIGHT_CHANNEL },
  webServer: {
    command: 'webpack serve --mode production --port 8002',
    env: { API_URL: 'http://localhost:8099/api' },
    url: 'http://localhost:8002',
    timeout: 120000,
  },
});
