import { defineConfig } from 'playwright/test';
import process from 'node:process';
import { CHROMIUM_ARGS, chromiumExecutable } from './tests/e2e/helpers/launch';

export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: '**/*.spec.ts',
  workers: 1,
  reporter: 'list',
  timeout: 60_000,
  webServer: {
    command: 'VITE_TEST=1 npm run build && npx vite preview --port 4173',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
  use: {
    baseURL: 'http://localhost:4173',
    headless: true,
    launchOptions: {
      executablePath: chromiumExecutable(),
      args: CHROMIUM_ARGS,
    },
  },
});
