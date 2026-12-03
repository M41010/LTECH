/**
 * Ayudas de las pruebas de extremo a extremo: el estado que el recorrido deja a la revisión, entrar, conversar en el
 * chat, axe y el desbordamiento horizontal.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Lo que el recorrido crea y la revisión (móvil y accesibilidad) vuelve a visitar. Solo vive en el stack desechable. */
export type EstadoRecorrido = {
  correo: string;
  contrasena: string;
  perfilIngles: string;
  perfilItaliano: string;
  sesionConversacion: string;
};

const ARCHIVO_ESTADO = join(dirname(fileURLToPath(import.meta.url)), "..", ".estado", "recorrido.json");

export function guardarEstado(estado: EstadoRecorrido): void {
  mkdirSync(dirname(ARCHIVO_ESTADO), { recursive: true });
  writeFileSync(ARCHIVO_ESTADO, JSON.stringify(estado, null, 2));
}

export function leerEstado(): EstadoRecorrido {
  return JSON.parse(readFileSync(ARCHIVO_ESTADO, "utf8")) as EstadoRecorrido;
}

/** Contraseña larga, sin el nombre ni el correo y que no está en la lista de filtradas. */
export function contrasenaAleatoria(): string {
  return `Ornitorrinco-Saltarin-${Math.random().toString(36).slice(2, 10)}`;
}

/** Id del final de una ruta como /perfiles/{id} o /sesion/{id}. */
export function idDeRuta(url: string, prefijo: "perfiles" | "sesion"): string {
  const id = new RegExp(`/${prefijo}/([^/?#]+)`).exec(new URL(url).pathname)?.[1];
  if (!id) throw new Error(`La URL ${url} no tiene id de ${prefijo}.`);
  return decodeURIComponent(id);
}

export async function entrar(page: Page, correo: string, contrasena: string): Promise<void> {
  await page.goto("/entrar");
  await page.getByLabel("Correo").fill(correo);
  await page.getByLabel("Contraseña", { exact: true }).fill(contrasena);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Buen[oa]s|Hola/);
}

/**
 * Escribe un mensaje en el chat, lo envía con Enter y espera la respuesta entera del tutor. Comprueba que llega por
 * SSE y en varios trozos: un observador va guardando el texto del turno del tutor mientras se escribe.
 */
export async function conversar(page: Page, texto: string): Promise<string> {
  const conversacion = page.getByRole("list", { name: "Conversación" });
  const turnosAntes = await conversacion.getByRole("listitem").count();
  await page.evaluate(() => {
    const lista = document.querySelector('ol[aria-label="Conversación"]');
    const vistos: string[] = [];
    (window as unknown as { textosTutor: string[] }).textosTutor = vistos;
    const observador = new MutationObserver(() => {
      const ultimo = lista?.lastElementChild?.textContent ?? "";
      if (ultimo.startsWith("Tutor:") && vistos.at(-1) !== ultimo) vistos.push(ultimo);
    });
    if (lista) observador.observe(lista, { childList: true, subtree: true, characterData: true });
  });

  const caja = page.getByRole("textbox", { name: "Tu mensaje" });
  await caja.fill(texto);
  const respuesta = page.waitForResponse((r) => /\/api\/sesiones\/[^/]+\/mensajes$/.test(r.url()) && r.request().method() === "POST");
  await caja.press("Enter");
  expect((await respuesta).headers()["content-type"]).toContain("text/event-stream");

  // Turno propio + turno del tutor; al terminar, el aviso para el lector de pantalla lo lee entero.
  await expect(conversacion.getByRole("listitem")).toHaveCount(turnosAntes + 2);
  await expect(conversacion.getByRole("listitem").nth(turnosAntes)).toContainText(texto);
  await expect(page.getByRole("status").filter({ hasText: "El tutor dice:" })).toBeAttached();
  await expect(caja).toBeEnabled();

  const textos = await page.evaluate(() => (window as unknown as { textosTutor: string[] }).textosTutor);
  const final = (await conversacion.getByRole("listitem").last().textContent()) ?? "";
  expect(final.length).toBeGreaterThan("Tutor:".length);
  // Se ha visto al menos un estado intermedio, más corto que el final: la respuesta ha llegado a trozos.
  expect(textos.some((t) => t.length > "Tutor:".length && t.length < final.length)).toBe(true);
  return final.replace(/^Tutor:/, "").trim();
}

/** Termina la sesión abierta desde la barra del chat y espera al resumen. */
export async function terminarSesion(page: Page, evaluacion: boolean): Promise<void> {
  await page.getByRole("button", { name: evaluacion ? "Terminar evaluación" : "Terminar sesión" }).click();
  const dialogo = page.getByRole("alertdialog");
  await expect(dialogo).toBeVisible();
  await dialogo.getByRole("button", { name: evaluacion ? "Terminar y ver mi nivel" : "Terminar y analizar" }).click();
  await page.waitForURL(/\/sesion\/[^/]+\/resumen$/);
}

/** Falla con las infracciones serias o críticas de axe (WCAG 2.x A y AA y buenas prácticas). */
export async function revisarAccesibilidad(page: Page, donde: string): Promise<void> {
  const resultado = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
  const graves = resultado.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id} (${v.impact}): ${v.help}\n    ${v.nodes.map((n) => n.target.join(" ")).slice(0, 5).join("\n    ")}`);
  expect(graves, `Infracciones de accesibilidad en ${donde}:\n${graves.join("\n")}`).toEqual([]);
}

/** Nada más ancho que la ventana: ni la página se desplaza en horizontal ni hay elementos que se salgan. */
export async function sinDesbordeHorizontal(page: Page, donde: string): Promise<void> {
  const fuera = await page.evaluate(() => {
    const ancho = document.documentElement.clientWidth;
    const desborda = document.documentElement.scrollWidth > ancho;
    const elementos: string[] = [];
    for (const el of document.body.querySelectorAll<HTMLElement>("*")) {
      const caja = el.getBoundingClientRect();
      if (caja.width === 0 || caja.height === 0) continue;
      // Dentro de una caja que se desplaza sola (tablas, gráficos) se permite: la página no se mueve.
      let enCajaDesplazable = false;
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        const estilo = getComputedStyle(p);
        if (["auto", "scroll", "hidden", "clip"].includes(estilo.overflowX)) {
          enCajaDesplazable = true;
          break;
        }
      }
      if (!enCajaDesplazable && (caja.right > ancho + 1 || caja.left < -1)) {
        const nombre = `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}.${[...el.classList].slice(0, 3).join(".")}`;
        elementos.push(`${nombre} (${Math.round(caja.left)}–${Math.round(caja.right)} px)`);
      }
    }
    return { desborda, ancho, scroll: document.documentElement.scrollWidth, elementos: elementos.slice(0, 8) };
  });
  expect(
    fuera.desborda || fuera.elementos.length > 0,
    `${donde} desborda en horizontal (ancho ${fuera.ancho} px, contenido ${fuera.scroll} px): ${fuera.elementos.join(", ")}`,
  ).toBe(false);
}
