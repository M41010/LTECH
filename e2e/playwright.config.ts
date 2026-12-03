import { defineConfig, devices } from "@playwright/test";

/**
 * Pruebas de extremo a extremo de LTECH. Se lanzan con `node scripts/e2e.mjs` desde la raíz, que levanta el stack
 * desechable y pasa su dirección en E2E_URL. El recorrido crea la cuenta y los datos; la revisión (móvil y axe) los usa
 * después, así que todo va en serie y sin reintentos (registrar dos veces la primera cuenta no tiene sentido).
 */
const enCi = Boolean(process.env.CI);

export default defineConfig({
  testDir: "./pruebas",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: enCi,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: enCi ? [["list"], ["html", { open: "never" }], ["github"]] : [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: process.env.E2E_URL ?? "http://127.0.0.1:3303",
    locale: "es-ES",
    timezoneId: "Europe/Madrid",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "recorrido", testMatch: /recorrido\.spec\.ts/, use: { ...devices["Desktop Chrome"] } },
    { name: "revision", testMatch: /revision\.spec\.ts/, dependencies: ["recorrido"], use: { ...devices["Desktop Chrome"] } },
  ],
});
