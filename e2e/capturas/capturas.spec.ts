/**
 * Capturas de pantalla del README con los datos de demostración que siembra `node scripts/capturas.mjs` (cuenta
 * ficticia, inglés e italiano). Escritorio a 1280×800 y móvil a 390 px, en claro y alguna en oscuro, sin animaciones
 * y solo cuando la página ha cargado sus datos (sin peticiones pendientes ni esqueletos de carga).
 */
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { conversar, entrar } from "../pruebas/comun";

type EstadoCapturas = { correo: string; contrasena: string; perfilIngles: string; perfilItaliano: string; sesionResumen: string };

const estado = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", ".estado", "capturas.json"), "utf8"),
) as EstadoCapturas;
const carpeta = process.env.CAPTURAS_DIR ?? join(dirname(fileURLToPath(import.meta.url)), "..", "..", "docs", "capturas");
const base = process.env.E2E_URL ?? "http://127.0.0.1:3304";

const ESCRITORIO = { width: 1280, height: 800 };
const MOVIL = { width: 390, height: 844 };

type Tema = "light" | "dark";

async function abrirPagina(browser: Browser, tamano: { width: number; height: number }, tema: Tema, movil = false): Promise<Page> {
  const contexto = await browser.newContext({
    viewport: tamano,
    deviceScaleFactor: movil ? 2 : 1,
    isMobile: movil,
    hasTouch: movil,
    colorScheme: tema,
    reducedMotion: "reduce",
    locale: "es-ES",
    timezoneId: "Europe/Madrid",
  });
  const page = await contexto.newPage();
  await entrar(page, estado.correo, estado.contrasena);
  return page;
}

type Opciones = {
  /** La página entera, no solo lo que cabe en la ventana (como mucho `altoMaximo` px). */
  entera?: boolean;
  altoMaximo?: number;
  /** Subir arriba del todo antes de la captura (el chat baja solo al último mensaje). */
  arriba?: boolean;
};

/** Espera a que la página esté quieta y guarda la captura. */
async function capturar(page: Page, nombre: string, listo: Locator, { entera = false, altoMaximo = 1600, arriba = false }: Opciones = {}): Promise<void> {
  await expect(listo).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  // Lo que tenga el foco no se resalta en la captura.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  if (arriba) await page.evaluate(() => window.scrollTo(0, 0));
  const ancho = page.viewportSize()?.width ?? ESCRITORIO.width;
  const alto = entera ? Math.min(altoMaximo, await page.evaluate(() => document.documentElement.scrollHeight)) : undefined;
  await page.screenshot({
    path: join(carpeta, `${nombre}.png`),
    animations: "disabled",
    caret: "hide",
    ...(alto ? { fullPage: true, clip: { x: 0, y: 0, width: ancho, height: alto } } : {}),
  });
}

/** Petición a la API con la cookie de la página y el `Origin` que pide para cambiar datos. */
async function api(page: Page, ruta: string, cuerpo: unknown): Promise<unknown> {
  const r = await page.request.post(`/api${ruta}`, { data: cuerpo, headers: { Origin: base } });
  expect(r.ok(), `${ruta} → ${r.status()}`).toBe(true);
  return (r.headers()["content-type"] ?? "").includes("json") ? r.json() : null;
}

test("capturas del README", async ({ browser }) => {
  // Inicio, en escritorio (claro) y en el móvil (oscuro).
  const escritorio = await abrirPagina(browser, ESCRITORIO, "light");
  await capturar(escritorio, "inicio", escritorio.getByRole("region", { name: "Tus idiomas" }), { entera: true });
  const movilOscuro = await abrirPagina(browser, MOVIL, "dark", true);
  await capturar(movilOscuro, "inicio-movil-oscuro", movilOscuro.getByRole("region", { name: "Tus idiomas" }));
  await movilOscuro.context().close();

  // Progreso del inglés: racha, calendario y niveles en el tiempo.
  await escritorio.goto(`/perfiles/${estado.perfilIngles}/progreso`);
  // Todo el historial: las cinco semanas de datos ocupan el ancho del gráfico de niveles.
  await expect(escritorio.getByRole("group", { name: /Mapa de actividad/ })).toBeVisible();
  const todo = escritorio.getByRole("radio", { name: "Todo" });
  await expect(async () => {
    await todo.check({ force: true, timeout: 2_000 });
    await expect(todo).toBeChecked({ timeout: 1_000 });
  }).toPass();
  await capturar(escritorio, "progreso", escritorio.getByRole("group", { name: /Mapa de actividad/ }), { entera: true });

  // Resumen de la última conversación analizada.
  await escritorio.goto(`/sesion/${estado.sesionResumen}/resumen`);
  await capturar(escritorio, "resumen", escritorio.getByRole("region", { name: /Errores de esta sesión/ }), { entera: true });

  // Administración: cuentas e invitaciones (sin contenido de nadie).
  await escritorio.goto("/admin");
  await capturar(escritorio, "admin", escritorio.getByRole("button", { name: "Crear invitación" }), { entera: true });

  // Repaso de una tarjeta en el móvil, con la respuesta a la vista y los cuatro botones.
  const movil = await abrirPagina(browser, MOVIL, "light", true);
  await movil.goto(`/perfiles/${estado.perfilIngles}/repaso`);
  await movil.getByRole("button", { name: "Mostrar respuesta" }).click();
  await capturar(movil, "repaso-movil", movil.getByRole("group", { name: "¿Cómo de bien la recordabas?" }));
  await movil.context().close();

  // La lección del día de italiano, en oscuro.
  const oscuro = await abrirPagina(browser, ESCRITORIO, "dark");
  const leccion = (await api(oscuro, "/sesiones", { perfilId: estado.perfilItaliano, tipo: "leccion" })) as { sesion: { id: string } };
  await oscuro.goto(`/sesion/${leccion.sesion.id}`);
  await capturar(oscuro, "leccion-oscuro", oscuro.getByRole("heading", { name: "Ejercicios" }), { arriba: true });
  await oscuro.context().close();

  // El chat: dos turnos ya hechos y el tercero escrito en la página, con la respuesta del tutor por SSE.
  const conversacion = (await api(escritorio, "/sesiones", { perfilId: estado.perfilIngles, tipo: "conversacion" })) as { sesion: { id: string } };
  for (const contenido of [
    "Today I finally finished the threat model for our new mobile banking app.",
    "The biggest risk we found is how the app stores the session tokens on the device.",
  ]) {
    await api(escritorio, `/sesiones/${conversacion.sesion.id}/mensajes`, { contenido });
  }
  await escritorio.goto(`/sesion/${conversacion.sesion.id}`);
  await expect(escritorio.getByRole("list", { name: "Conversación" }).getByRole("listitem")).toHaveCount(5);
  await conversar(escritorio, "We decided to move them to the Android Keystore and the iOS Keychain.");
  await capturar(escritorio, "conversacion", escritorio.getByRole("textbox", { name: "Tu mensaje" }), { arriba: true });
  await escritorio.context().close();
});
