import { defineConfig, devices } from "@playwright/test";

/**
 * Capturas de pantalla del README. Se lanzan con `node scripts/capturas.mjs` desde la raíz, que levanta el stack
 * desechable, siembra los datos de demostración y pasa la dirección en E2E_URL y la carpeta de salida en CAPTURAS_DIR.
 * No forma parte de las pruebas de extremo a extremo (playwright.config.ts solo mira ./pruebas).
 */
export default defineConfig({
  testDir: "./capturas",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  outputDir: "./test-results/capturas",
  use: {
    baseURL: process.env.E2E_URL ?? "http://127.0.0.1:3304",
    locale: "es-ES",
    timezoneId: "Europe/Madrid",
    trace: "retain-on-failure",
  },
  projects: [{ name: "capturas", use: { ...devices["Desktop Chrome"], deviceScaleFactor: 1 } }],
});
