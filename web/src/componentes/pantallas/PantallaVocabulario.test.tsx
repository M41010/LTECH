// @vitest-environment jsdom
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AnchorHTMLAttributes } from "react";
import { describe, expect, it, vi } from "vitest";
import type { Perfil, TarjetaVocabulario } from "@/lib/tipos";
import { json, pintar, simularApi } from "@/pruebas/utilidades";
import { PantallaVocabulario } from "./PantallaVocabulario";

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

const tarjeta = (id: string, expresion: string, traduccion: string): TarjetaVocabulario => ({
  id,
  expresion,
  traduccion,
  ejemplo: "",
  estado: "nueva",
  vence: "2026-12-01T10:00:00.000Z",
  estabilidad: 0,
  dificultad: 0,
  ultimoRepaso: null,
  repeticiones: 0,
  lapsos: 0,
  creadaEn: "2026-12-01T10:00:00.000Z",
});

const LOOK = tarjeta("t2", "to look into", "investigar");
const ROLL = tarjeta("t1", "to roll out", "desplegar");
const lista = (tarjetas: TarjetaVocabulario[]) => json({ tarjetas, total: tarjetas.length, pagina: 1, porPagina: 50 });

describe("PantallaVocabulario", () => {
  it("lista, busca y borra con confirmación propia", async () => {
    const usuario = userEvent.setup();
    let borrada = false;
    const fetchFalso = simularApi({
      "GET /api/perfiles/p1": json({ perfil: PERFIL, erroresFrecuentes: [], vocabularioPendiente: 2, ultimaSesion: null, sesionEnCurso: null }),
      "GET /api/idiomas": json({ idiomas: [] }),
      "GET /api/perfiles/p1/tarjetas?pagina=1&porPagina=50": () => lista(borrada ? [LOOK] : [LOOK, ROLL]),
      "GET /api/perfiles/p1/tarjetas?pagina=1&porPagina=50&busqueda=roll": () => lista([ROLL]),
      "DELETE /api/tarjetas/t1": () => {
        borrada = true;
        return new Response(null, { status: 204 });
      },
    });
    pintar(<PantallaVocabulario perfilId="p1" />);

    expect(await screen.findByText("to roll out")).toBeTruthy();
    expect(screen.getByText("to look into")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Repasar (2)" }).getAttribute("href")).toBe("/perfiles/p1/repaso");

    await usuario.type(screen.getByRole("searchbox", { name: "Buscar" }), "roll");
    await waitFor(() => expect(screen.queryByText("to look into")).toBeNull());
    expect(screen.getByText("1 resultado para «roll»")).toBeTruthy();
    await usuario.clear(screen.getByRole("searchbox", { name: "Buscar" }));
    expect(await screen.findByText("to look into")).toBeTruthy();

    await usuario.click(screen.getByRole("button", { name: "Borrar «to roll out»" }));
    expect(screen.getByRole("alertdialog", { name: "¿Borrar esta expresión?" })).toBeTruthy();
    // Cancelar no borra nada.
    await usuario.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(fetchFalso.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);

    await usuario.click(screen.getByRole("button", { name: "Borrar «to roll out»" }));
    await usuario.click(screen.getByRole("button", { name: "Borrar la expresión" }));
    await waitFor(() => expect(screen.queryByText("to roll out")).toBeNull());
    expect(screen.getByText("to look into")).toBeTruthy();
  });

  it("sin vocabulario todavía, lo explica", async () => {
    simularApi({
      "GET /api/perfiles/p1": json({ perfil: PERFIL, erroresFrecuentes: [], vocabularioPendiente: 0, ultimaSesion: null, sesionEnCurso: null }),
      "GET /api/idiomas": json({ idiomas: [] }),
      "GET /api/perfiles/p1/tarjetas?pagina=1&porPagina=50": lista([]),
    });
    pintar(<PantallaVocabulario perfilId="p1" />);
    expect(await screen.findByText("Todavía no hay vocabulario")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Repasar/ })).toBeNull();
  });
});
