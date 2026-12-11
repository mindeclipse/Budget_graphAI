import { defineConfig, devices } from "@playwright/test";

const PORT = 3005;
const BASE_URL = `http://localhost:${PORT}`;

export const E2E_TEST_ENV = {
  TZ: "UTC",
  NEXT_PUBLIC_SUPABASE_URL: `${BASE_URL}/e2e-mock-supabase`,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "mock-e2e-anon-key",
  SUPABASE_SERVICE_ROLE_KEY: "mock-e2e-service-role-key",
  APP_ACCESS_PIN: "1234",
  APP_API_SECRET: "e2e-test-api-secret-key-at-least-32-bytes-long",
  SESSION_SECRET: "e2e-test-session-secret-key-at-least-32-bytes",
  CRON_SECRET: "e2e-test-cron-secret-key-at-least-32-bytes-long",
  TELEGRAM_BOT_TOKEN: "e2e-mock-bot-token",
  TELEGRAM_CHAT_ID: "123456789",
  TELEGRAM_WEBHOOK_SECRET: "e2e-test-telegram-webhook-secret-32",
  MONOBANK_WEBHOOK_SECRET: "e2e-test-monobank-webhook-secret-32",
  GEMINI_API_KEY: "e2e-mock-gemini-key",
  APP_URL: BASE_URL,
  NEXT_PUBLIC_APP_URL: BASE_URL,
};

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI
    ? [["github"], ["html", { open: "never" }]]
    : [["list"], ["html", { open: "never" }]],
  timeout: 30_000,
  expect: {
    timeout: 8_000,
  },
  use: {
    baseURL: BASE_URL,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    locale: "uk-UA",
    timezoneId: "Europe/Kyiv",
  },
  projects: [
    {
      name: "desktop-chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: "mobile-pwa",
      use: {
        ...devices["Pixel 7"],
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  webServer: {
    command: `npx next start -p ${PORT} -H localhost`,
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
    env: {
      ...E2E_TEST_ENV,
    },
  },
});
