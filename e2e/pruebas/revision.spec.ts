/**
 * Revisión de las páginas principales con los datos que deja el recorrido: a 375 px nada desborda en horizontal, y axe
 * no encuentra infracciones serias ni críticas (en claro y en oscuro). Corre después del recorrido (dependencia en
 * playwright.config.ts) y entra con la cuenta que creó.
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { entrar, leerEstado, revisarAccesibilidad, sinDesbordeHorizontal, type EstadoRecorrido } from "./comun";

// Sin «serial»: si una página falla, las demás se revisan igual (el trabajador se reinicia y vuelve a entrar).
test.describe.configure({ mode: "default" });

let contexto: BrowserContext;
let page: Page;
let estado: EstadoRecorrido;

/** Ruta y algo que tiene que verse cuando la página ya ha cargado sus datos. */
type Pagina = { nombre: string; ruta: () => string; listo: (p: Page) => ReturnType<Page["getByRole"]> | ReturnType<Page["getByText"]> };

const CON_SESION: Pagina[] = [
  { nombre: "inicio", ruta: () => "/", listo: (p) => p.getByRole("region", { name: "Tus idiomas" }) },
  { nombre: "nuevo idioma", ruta: () => "/perfiles/nuevo", listo: (p) => p.getByRole("radio", { name: /Francés/ }) },
  { nombre: "perfil de inglés", ruta: () => `/perfiles/${estado.perfilIngles}`, listo: (p) => p.getByRole("region", { name: "Niveles" }) },
  { nombre: "progreso", ruta: () => `/perfiles/${estado.perfilIngles}/progreso`, listo: (p) => p.getByRole("group", { name: /Mapa de actividad/ }) },
  { nombre: "errores", ruta: () => `/perfiles/${estado.perfilIngles}/errores`, listo: (p) => p.getByText("I've been working here since 2019.").first() },
  { nombre: "vocabulario", ruta: () => `/perfiles/${estado.perfilIngles}/vocabulario`, listo: (p) => p.getByText("to roll out").first() },
  { nombre: "repaso", ruta: () => `/perfiles/${estado.perfilIngles}/repaso`, listo: (p) => p.getByRole("heading", { level: 1 }) },
  { nombre: "currículo de italiano", ruta: () => `/perfiles/${estado.perfilItaliano}/curriculo`, listo: (p) => p.getByRole("heading", { level: 1 }) },
  { nombre: "conversación", ruta: () => `/sesion/${estado.sesionConversacion}`, listo: (p) => p.getByRole("list", { name: "Conversación" }) },
  { nombre: "resumen", ruta: () => `/sesion/${estado.sesionConversacion}/resumen`, listo: (p) => p.getByRole("region", { name: /Errores de esta sesión/ }) },
  { nombre: "tu cuenta", ruta: () => "/cuenta", listo: (p) => p.getByRole("heading", { level: 1 }) },
  { nombre: "administración", ruta: () => "/admin", listo: (p) => p.getByRole("button", { name: "Crear invitación" }) },
];

const SIN_SESION: Pagina[] = [
  { nombre: "entrar", ruta: () => "/entrar", listo: (p) => p.getByRole("button", { name: "Entrar", exact: true }) },
  { nombre: "registro cerrado", ruta: () => "/registro", listo: (p) => p.getByRole("heading", { name: "El registro está cerrado" }) },
  { nombre: "404", ruta: () => "/esto-no-existe", listo: (p) => p.getByRole("heading", { name: "Esta página no existe" }) },
];

async function abrir(p: Page, pagina: Pagina): Promise<void> {
  await p.goto(pagina.ruta());
  await expect(pagina.listo(p)).toBeVisible();
  // Que no quede ningún esqueleto de carga a medias.
  await expect(p.locator('[aria-busy="true"]')).toHaveCount(0);
}

test.beforeAll(async ({ browser }) => {
  estado = leerEstado();
  contexto = await browser.newContext();
  page = await contexto.newPage();
  await entrar(page, estado.correo, estado.contrasena);
});

test.afterAll(async () => {
  await contexto.close();
});

test.describe("a 375 px de ancho nada desborda en horizontal", () => {
  test.beforeAll(async () => {
    await page.setViewportSize({ width: 375, height: 740 });
  });

  for (const pagina of CON_SESION) {
    test(pagina.nombre, async () => {
      await abrir(page, pagina);
      await sinDesbordeHorizontal(page, pagina.nombre);
    });
  }

  test("páginas sin sesión", async ({ browser }) => {
    const anonimo = await browser.newContext({ viewport: { width: 375, height: 740 } });
    const p = await anonimo.newPage();
    for (const pagina of SIN_SESION) {
      await abrir(p, pagina);
      await sinDesbordeHorizontal(p, pagina.nombre);
    }
    await anonimo.close();
  });
});

for (const tema of ["light", "dark"] as const) {
  test.describe(`axe sin infracciones serias ni críticas (tema ${tema === "light" ? "claro" : "oscuro"})`, () => {
    test.beforeAll(async () => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.emulateMedia({ colorScheme: tema });
    });

    for (const pagina of CON_SESION) {
      test(pagina.nombre, async () => {
        await abrir(page, pagina);
        await revisarAccesibilidad(page, `${pagina.nombre} (${tema})`);
      });
    }

    test("páginas sin sesión", async ({ browser }) => {
      const anonimo = await browser.newContext({ colorScheme: tema });
      const p = await anonimo.newPage();
      for (const pagina of SIN_SESION) {
        await abrir(p, pagina);
        await revisarAccesibilidad(p, `${pagina.nombre} (${tema})`);
      }
      await anonimo.close();
    });
  });
}
