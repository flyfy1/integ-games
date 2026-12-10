import { defineConfig, devices } from '@playwright/test';

/**
 * The dev server the suite runs against. Other checkouts of this repo run dev servers on the same machine, and a
 * server that is already listening may be serving someone else's code, so:
 * - `E2E_PORT` picks the port (default 5187); run a second checkout's suite on a port of its own;
 * - the suite always starts its own server and fails loudly when the port is taken (`--strictPort`): it never
 *   tests whatever happens to be listening. Set `E2E_REUSE=1` to reuse a server you started yourself from this
 *   checkout.
 */
const port = Number(process.env.E2E_PORT) || 5187;
const origin = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './tests/e2e',
  outputDir: './test-results/e2e',
  fullyParallel: true,
  use: { baseURL: origin, trace: 'retain-on-failure', launchOptions: { args: ['--mute-audio'], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) } },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['iPhone 13'], browserName: 'chromium' } }
  ],
  webServer: { command: `npm run dev -- --host 127.0.0.1 --port ${port} --strictPort`, url: origin, reuseExistingServer: process.env.E2E_REUSE === '1' }
});
