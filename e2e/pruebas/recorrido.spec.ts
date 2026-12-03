/**
 * El recorrido completo de una persona, en orden y con la misma página: primera cuenta (admin) → inglés y evaluación
 * inicial por el chat → conversación y su análisis → italiano y la lección del día → repaso con el teclado → progreso
 * → invitación → salir. Después, una segunda cuenta con la invitación que no puede ver el perfil de la primera.
 *
 * Contra un stack desechable con IA_PROVEEDOR=falso (respuestas fijas) y sin voz: node scripts/e2e.mjs.
 */
import { expect, test, type Page } from "@playwright/test";
import { contrasenaAleatoria, conversar, guardarEstado, idDeRuta, terminarSesion } from "./comun";

test.describe.configure({ mode: "serial" });

const admin = {
  nombre: "Ana",
  correo: `ana-${Date.now()}@ejemplo.test`,
  contrasena: contrasenaAleatoria(),
};

let page: Page;
let perfilIngles = "";
let perfilItaliano = "";
let sesionConversacion = "";
let enlaceInvitacion = "";

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
});

test.afterAll(async () => {
  await page.close();
});

test("la primera cuenta se registra y es la de admin", async () => {
  await page.goto("/registro");
  await expect(page.getByRole("heading", { name: "Crear cuenta" })).toBeVisible();
  await page.getByLabel("Nombre").fill(admin.nombre);
  await page.getByLabel("Correo").fill(admin.correo);
  await page.getByLabel("Contraseña", { exact: true }).fill(admin.contrasena);
  await expect(page.getByText("Al menos 12 caracteres (una frase corta funciona muy bien). (cumple)")).toBeAttached();
  await page.getByRole("button", { name: "Crear cuenta" }).click();

  await page.waitForURL("**/perfiles/nuevo");
  await expect(page.getByRole("heading", { name: "Nuevo idioma" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Admin", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: `Tu cuenta: ${admin.nombre}` })).toBeVisible();
});

test("perfil de inglés y evaluación inicial por el chat", async () => {
  await page.getByRole("radio", { name: /Inglés/ }).check({ force: true });
  await expect(page.getByRole("radio", { name: /Perfeccionamiento/ })).toBeChecked();
  await page.getByRole("button", { name: "Empezar la evaluación" }).click();

  await page.waitForURL(/\/sesion\/[^/]+$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Evaluación de inglés");
  // El tutor abre la evaluación.
  await expect(page.getByRole("list", { name: "Conversación" }).getByRole("listitem")).toHaveCount(1);

  const respuesta = await conversar(page, "Hi! I live in Ireland since 2019 and I work in cybersecurity.");
  expect(respuesta.length).toBeGreaterThan(10);
  await conversar(page, "Yesterday I have been to a meeting where we discussed about the audit results.");

  await terminarSesion(page, true);
  await expect(page.getByRole("heading", { name: "Tu nivel", level: 1 })).toBeVisible();
  await expect(page.getByText("Tu nivel global")).toBeVisible();
  const destrezas = page.getByRole("region", { name: "Nivel por destreza" });
  await expect(destrezas).toContainText("B1");
  await expect(destrezas).toContainText("B2");
  await expect(page.getByRole("heading", { name: "Por qué" })).toBeVisible();

  perfilIngles = idDeRuta(await page.getByRole("link", { name: "Inglés" }).first().evaluate((a: HTMLAnchorElement) => a.href), "perfiles");
});

test("una conversación y el resumen de su análisis", async () => {
  // Tras la evaluación, la sesión de hoy del inglés es una conversación.
  await page.getByRole("button", { name: "Conversación", exact: true }).click();
  await page.waitForURL(/\/sesion\/[^/]+$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Conversación de inglés");
  sesionConversacion = idDeRuta(page.url(), "sesion");

  await conversar(page, "I'm agree that automation is important, but depends of the context.");
  await conversar(page, "Last week I explained to my boss the vulnerabilities that we found it.");
  await terminarSesion(page, false);

  await expect(page.getByRole("heading", { name: "Resumen de la sesión", level: 1 })).toBeVisible();
  await expect(page.getByRole("region", { name: /Errores de esta sesión/ })).toContainText("I've been working here since 2019.");
  await expect(page.getByRole("region", { name: /Expresiones nuevas/ })).toContainText("to roll out");
  await expect(page.getByRole("region", { name: /Lo que has hecho bien/ })).toBeVisible();
  await expect(page.getByText("Escribe cinco frases sobre cosas que haces desde hace tiempo")).toBeVisible();
});

test("perfil de italiano: evaluación y la lección del día", async () => {
  await page.goto("/");
  await page.getByRole("link", { name: "Añadir otro idioma" }).click();
  await page.waitForURL("**/perfiles/nuevo");
  await expect(page.getByRole("radio", { name: /Inglés/ })).toBeDisabled();
  await page.getByRole("radio", { name: /Italiano/ }).check({ force: true });
  await expect(page.getByRole("radio", { name: /Desde cero/ })).toBeChecked();
  await page.getByRole("button", { name: "Empezar la evaluación" }).click();
  await page.waitForURL(/\/sesion\/[^/]+$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Evaluación de italiano");
  await conversar(page, "Ciao! Mi chiamo Ana e sono spagnola. Abito in Irlanda.");
  await terminarSesion(page, true);
  await expect(page.getByRole("heading", { name: "Tu nivel", level: 1 })).toBeVisible();
  perfilItaliano = idDeRuta(await page.getByRole("link", { name: "Italiano" }).first().evaluate((a: HTMLAnchorElement) => a.href), "perfiles");

  // Desde cero: la sesión de hoy es la lección de la unidad actual.
  const botonLeccion = page.getByRole("button", { name: /^Lección: / });
  const unidad = ((await botonLeccion.textContent()) ?? "").replace(/^Lección:\s*/, "").trim();
  expect(unidad.length).toBeGreaterThan(0);
  await botonLeccion.click();
  await page.waitForURL(/\/sesion\/[^/]+$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Lección de italiano");

  // La lección es el primer mensaje del tutor, con las soluciones plegadas.
  const leccion = page.getByRole("list", { name: "Conversación" }).getByRole("listitem").first();
  await expect(leccion.getByRole("heading", { name: "Saludos y presentaciones" })).toBeVisible();
  await expect(leccion.getByRole("heading", { name: "Ejercicios" })).toBeVisible();
  await expect(leccion.getByText("Ciao, mi chiamo Ana. Sono spagnola.")).toBeVisible();
  const soluciones = leccion.locator("details").filter({ has: page.locator("summary", { hasText: "Soluciones" }) });
  await expect(soluciones).not.toHaveAttribute("open");
  await expect(leccion.getByText("Io mi chiamo Manuel.")).toBeHidden();
  await soluciones.locator("summary").click();
  await expect(soluciones).toHaveAttribute("open", "");
  await expect(leccion.getByText("Io mi chiamo Manuel.")).toBeVisible();

  await conversar(page, "Io mi chiamo Ana. Tu sei italiano? Buongiorno!");
  await terminarSesion(page, false);
  await expect(page.getByRole("heading", { name: "Resumen de la lección", level: 1 })).toBeVisible();
  const resultado = page.getByRole("region", { name: "Objetivos de la unidad cumplidos" });
  await expect(resultado).toContainText(unidad);
  await expect(resultado).toContainText(/Siguiente unidad: .+ \([ABC][12]\)\./);
  await expect(resultado).not.toContainText(`Siguiente unidad: ${unidad} (`);
});

test("repaso de tarjetas con el teclado (1–4)", async () => {
  await page.goto(`/perfiles/${perfilIngles}/repaso`);
  const progreso = page.getByText(/^Tarjeta 1 de \d+$/);
  await expect(progreso).toBeVisible();
  const total = Number(/de (\d+)/.exec((await progreso.textContent()) ?? "")?.[1]);
  expect(total).toBeGreaterThanOrEqual(2);

  // Primera tarjeta: Espacio enseña la respuesta y 3 («Bien») la puntúa.
  const primera = page.getByRole("article", { name: /^Tarjeta: / });
  await expect(primera).toBeFocused();
  await page.keyboard.press("Space");
  const notas = page.getByRole("group", { name: "¿Cómo de bien la recordabas?" });
  await expect(notas.getByRole("button")).toHaveCount(4);
  await expect(notas.getByRole("button", { name: /\(tecla 1\)$/ })).toBeVisible();
  await page.keyboard.press("3");
  await expect(page.getByText(`Tarjeta 2 de ${total}`)).toBeVisible();

  // El resto, con 4 y 1 alternando: se cuentan en el final.
  for (let i = 2; i <= total; i++) {
    await expect(page.getByRole("button", { name: "Mostrar respuesta" })).toBeVisible();
    await page.keyboard.press("Space");
    await expect(notas).toBeVisible();
    await page.keyboard.press(i % 2 === 0 ? "4" : "1");
    if (i < total) await expect(page.getByText(`Tarjeta ${i + 1} de ${total}`)).toBeVisible();
  }
  await expect(page.getByRole("heading", { name: "Repaso terminado" })).toBeVisible();
  await expect(page.getByText(`Has repasado ${total} tarjetas.`)).toBeVisible();
});

test("el progreso pinta los gráficos y la tabla de datos", async () => {
  await page.goto(`/perfiles/${perfilIngles}/progreso`);
  await expect(page.getByRole("heading", { name: "Tu progreso", level: 1 })).toBeVisible();
  await expect(page.getByRole("group", { name: /Mapa de actividad de los últimos 90 días/ })).toBeVisible();
  await expect(page.getByRole("group", { name: /Repasos por día/ })).toBeVisible();
  await expect(page.getByRole("group", { name: /en el tiempo\. Usa las flechas/ }).first()).toBeVisible();
  await expect(page.getByRole("group", { name: /Errores activos y superados por semana/ })).toBeVisible();
  expect(await page.locator("svg[aria-hidden] rect, svg[aria-hidden] path, svg[aria-hidden] circle").count()).toBeGreaterThan(10);

  // La alternativa accesible: los datos en una tabla, plegada.
  const abrir = page.getByText("Ver los datos en una tabla").first();
  await abrir.click();
  const tabla = page.getByRole("region").filter({ has: page.getByRole("table") }).first();
  await expect(tabla).toBeVisible();
  await expect(tabla.getByRole("columnheader").first()).toBeVisible();
  expect(await tabla.getByRole("row").count()).toBeGreaterThan(1);
});

test("el admin crea un enlace de invitación y sale", async () => {
  await page.getByRole("link", { name: "Admin", exact: true }).click();
  await page.waitForURL("**/admin");
  await expect(page.getByRole("heading", { name: "Administración", level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "Crear invitación" }).click();
  const enlace = page.getByRole("textbox", { name: /Enlace para registrarse/ });
  await expect(enlace).toHaveValue(/\/registro\?invitacion=/);
  enlaceInvitacion = await enlace.inputValue();

  guardarEstado({ correo: admin.correo, contrasena: admin.contrasena, perfilIngles, perfilItaliano, sesionConversacion });

  await page.getByRole("button", { name: "Salir", exact: true }).click();
  await page.waitForURL(/\/entrar$/);
  await expect(page.getByRole("button", { name: "Entrar", exact: true })).toBeVisible();
  // Salir lleva a «Entrar» sin `volver`: los 401 de las consultas que quedaban en pantalla no redirigen.
  await expect(page).toHaveURL(/\/entrar$/);
  // Sin sesión, una página de la app vuelve a «Entrar».
  await page.goto(`/perfiles/${perfilIngles}`);
  await page.waitForURL(/\/entrar\?volver=/);
});

test("una segunda cuenta con la invitación no ve el perfil de la primera", async ({ browser }) => {
  const contexto = await browser.newContext();
  const otra = await contexto.newPage();
  try {
    await otra.goto(enlaceInvitacion);
    await expect(otra.getByText(/Te han invitado a LTECH/)).toBeVisible();
    // El token no se queda en la barra de direcciones.
    await expect(otra).toHaveURL(/\/registro$/);
    await otra.getByLabel("Nombre").fill("Bruno");
    await otra.getByLabel("Correo").fill(`bruno-${Date.now()}@ejemplo.test`);
    await otra.getByLabel("Contraseña", { exact: true }).fill(contrasenaAleatoria());
    await otra.getByRole("button", { name: "Crear cuenta" }).click();
    await otra.waitForURL("**/perfiles/nuevo");
    await expect(otra.getByRole("link", { name: "Tu cuenta: Bruno" })).toBeVisible();
    await expect(otra.getByRole("link", { name: "Admin", exact: true })).toHaveCount(0);

    // El perfil de la primera cuenta: la API responde 404 y la web no enseña nada de él.
    const respuesta = otra.waitForResponse((r) => r.url().includes(`/api/perfiles/${perfilIngles}`) && r.request().method() === "GET");
    await otra.goto(`/perfiles/${perfilIngles}`);
    expect((await respuesta).status()).toBe(404);
    const aviso = otra.getByRole("alert").filter({ hasText: "No se ha podido cargar este idioma" });
    await expect(aviso).toContainText("No existe ese perfil de idioma");
    await expect(otra.getByRole("heading", { name: "Inglés" })).toHaveCount(0);

    // Una ruta que no existe da la página 404.
    const pagina = await otra.goto("/esto-no-existe");
    expect(pagina?.status()).toBe(404);
    await expect(otra.getByRole("heading", { name: "Esta página no existe" })).toBeVisible();

    // Y la invitación ya no sirve otra vez.
    await contexto.clearCookies();
    await otra.goto(enlaceInvitacion);
    await expect(otra.getByRole("heading", { name: "Esta invitación no vale" })).toBeVisible();
  } finally {
    await contexto.close();
  }
});
