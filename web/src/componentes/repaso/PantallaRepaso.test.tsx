// @vitest-environment jsdom
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AnchorHTMLAttributes } from "react";
import { describe, expect, it, vi } from "vitest";
import type { Perfil, TarjetaVocabulario } from "@/lib/tipos";
import { cuerpoDeLlamada, json, pintar, simularApi } from "@/pruebas/utilidades";
import { PantallaRepaso } from "./PantallaRepaso";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ href, ...resto }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...resto} />,
}));

const PERFIL: Perfil = {
  id: "p1",
  idioma: "en",
  modo: "perfeccionamiento",
  niveles: { comprension_oral: null, expresion_oral: null, lectura: "B2", escritura: "B2", gramatica: "B1", vocabulario: "B2" },
  nivelGlobal: "B2",
  fechaUltimaEvaluacion: "2026-11-30T10:00:00Z",
  evaluacionPendiente: false,
  reevaluacionPendiente: false,
  proximaReevaluacion: null,
  unidadActual: null,
  sesionRecomendada: { tipo: "conversacion", unidad: null },
  creadoEn: "2026-11-30T10:00:00Z",
};

const tarjeta = (id: string, expresion: string, traduccion: string, ejemplo: string): TarjetaVocabulario => ({
  id,
  expresion,
  traduccion,
  ejemplo,
  estado: "nueva",
  vence: "2026-12-01T10:00:00.000Z",
  estabilidad: 0,
  dificultad: 0,
  ultimoRepaso: null,
  repeticiones: 0,
  lapsos: 0,
  creadaEn: "2026-12-01T10:00:00.000Z",
});

const ROLL = tarjeta("t1", "to roll out", "desplegar", "We rolled out the fix on Friday.");
const LOOK = tarjeta("t2", "to look into", "investigar", "I'll look into it.");

const BASE = {
  "GET /api/perfiles/p1": json({ perfil: PERFIL, erroresFrecuentes: [], vocabularioPendiente: 2, ultimaSesion: null, sesionEnCurso: null }),
  "GET /api/idiomas": json({ idiomas: [{ codigo: "en", nombre: "Inglés", nombreNativo: "English", modoPorDefecto: "perfeccionamiento", categoriasError: [] }] }),
};

const repasada = (t: TarjetaVocabulario) =>
  json({ tarjeta: { ...t, estado: "repaso", repeticiones: 1 }, proximoRepaso: "2026-12-04T18:00:00.000Z", intervaloDias: 2 });

describe("PantallaRepaso", () => {
  it("con el teclado: espacio enseña la respuesta y los intervalos, 1–4 contestan; un fallo de red no pierde la tarjeta", async () => {
    const usuario = userEvent.setup();
    let fallar = true;
    let pendientesPedidas = 0;
    const fetchFalso = simularApi({
      ...BASE,
      "GET /api/perfiles/p1/tarjetas/pendientes?limite=20": () => {
        pendientesPedidas += 1;
        return pendientesPedidas === 1 ? json({ tarjetas: [ROLL, LOOK], total: 2 }) : json({ tarjetas: [], total: 0 });
      },
      "POST /api/tarjetas/t1/repaso": () => repasada(ROLL),
      "POST /api/tarjetas/t2/repaso": () => {
        if (fallar) {
          fallar = false;
          throw new TypeError("Failed to fetch");
        }
        return repasada(LOOK);
      },
    });
    pintar(<PantallaRepaso perfilId="p1" />);

    expect(await screen.findByText("to roll out")).toBeTruthy();
    expect(screen.getByText("Tarjeta 1 de 2")).toBeTruthy();
    expect(screen.queryByText("desplegar")).toBeNull();
    // Sin ver la respuesta, las notas no hacen nada.
    await usuario.keyboard("3");
    expect(fetchFalso.mock.calls.some(([url]) => String(url).includes("/repaso"))).toBe(false);

    await waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe("Tarjeta: to roll out"));
    await usuario.keyboard(" ");
    expect(screen.getByText("desplegar")).toBeTruthy();
    expect(screen.getByText("We rolled out the fix on Friday.")).toBeTruthy();
    // Intervalos de una tarjeta nueva con FSRS-6 por defecto (ADR 0009).
    expect(screen.getByRole("button", { name: "Otra vez: vuelve en 10 min (tecla 1)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Difícil: vuelve en 15 min (tecla 2)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Bien: vuelve en 2 días (tecla 3)" })).toBeTruthy();

    await usuario.keyboard("3");
    expect(await screen.findByText("to look into")).toBeTruthy();
    expect(screen.getByText("Tarjeta 2 de 2")).toBeTruthy();
    const llamada = fetchFalso.mock.calls.findIndex(([url]) => url === "/api/tarjetas/t1/repaso");
    expect(cuerpoDeLlamada(fetchFalso, llamada)).toEqual({ nota: 3, venceVisto: ROLL.vence });

    // La segunda falla por la red: la tarjeta sigue, con la respuesta a la vista y «Reintentar».
    await usuario.click(screen.getByRole("button", { name: "Mostrar respuesta" }));
    await usuario.click(screen.getByRole("button", { name: /^Fácil/ }));
    const alerta = await screen.findByRole("alert");
    expect(alerta.textContent).toMatch(/No se ha guardado el repaso/);
    expect(screen.getByText("to look into")).toBeTruthy();
    expect(screen.getByText("investigar")).toBeTruthy();

    await usuario.click(screen.getByRole("button", { name: "Reintentar con «Fácil»" }));
    expect(await screen.findByRole("heading", { name: "Repaso terminado" })).toBeTruthy();
    expect(screen.getByText("Has repasado 2 tarjetas.")).toBeTruthy();
    const recuento = (nombre: string) => screen.getByText(nombre, { selector: "dt" }).nextElementSibling?.textContent;
    expect([recuento("Otra vez"), recuento("Difícil"), recuento("Bien"), recuento("Fácil")]).toEqual(["0", "0", "1", "1"]);
    expect(screen.getByRole("link", { name: "Volver al inicio" }).getAttribute("href")).toBe("/");
    // Ya no queda nada pendiente: no se ofrece seguir.
    await waitFor(() => expect(pendientesPedidas).toBe(2));
    expect(screen.queryByRole("button", { name: /Seguir repasando/ })).toBeNull();
  });

  it("si el repaso ya estaba guardado (409 tarjeta_ya_repasada), pasa a la siguiente sin error", async () => {
    const usuario = userEvent.setup();
    simularApi({
      ...BASE,
      "GET /api/perfiles/p1/tarjetas/pendientes?limite=20": json({ tarjetas: [ROLL, LOOK], total: 2 }),
      "POST /api/tarjetas/t1/repaso": json({ error: { codigo: "tarjeta_ya_repasada", mensaje: "Ya estaba repasada." } }, 409),
    });
    pintar(<PantallaRepaso perfilId="p1" />);
    await usuario.click(await screen.findByRole("button", { name: "Mostrar respuesta" }));
    await usuario.click(screen.getByRole("button", { name: /^Bien/ }));
    expect(await screen.findByText("to look into")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("sin nada pendiente, lo dice y ofrece volver", async () => {
    simularApi({ ...BASE, "GET /api/perfiles/p1/tarjetas/pendientes?limite=20": json({ tarjetas: [], total: 0 }) });
    pintar(<PantallaRepaso perfilId="p1" />);
    expect(await screen.findByText("Nada que repasar ahora")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Ver tu vocabulario" }).getAttribute("href")).toBe("/perfiles/p1/vocabulario");
  });

  it("si no cargan las tarjetas, error con reintentar", async () => {
    simularApi({
      ...BASE,
      "GET /api/perfiles/p1/tarjetas/pendientes?limite=20": json({ error: { codigo: "error_interno", mensaje: "Algo ha fallado en el servidor." } }, 500),
    });
    pintar(<PantallaRepaso perfilId="p1" />);
    expect(await screen.findByText("No se han podido cargar las tarjetas")).toBeTruthy();
    expect(screen.getByText("Algo ha fallado en el servidor.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeTruthy();
  });
});
