// @vitest-environment jsdom
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AnchorHTMLAttributes } from "react";
import { describe, expect, it, vi } from "vitest";
import type { Perfil, UnidadCurriculo } from "@/lib/tipos";
import { cuerpoDeLlamada, json, pintar, simularApi } from "@/pruebas/utilidades";
import { BotonSesionDeHoy } from "../BotonSesionDeHoy";
import { PantallaCurriculo } from "./PantallaCurriculo";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push }) }));
vi.mock("next/link", () => ({
  default: ({ href, ...resto }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...resto} />,
}));

const unidad = (n: number, titulo: string, estado: UnidadCurriculo["estado"]): UnidadCurriculo => ({
  id: `u${n}`,
  clave: `a1-0${n}`,
  nivel: "A1",
  orden: n,
  titulo,
  objetivos: [`Objetivo de ${titulo}.`],
  estado,
});

const UNIDADES = [unidad(1, "Saludos y presentaciones", "completada"), unidad(2, "Números", "en_curso"), unidad(3, "La familia", "pendiente")];

const perfil = (actual: UnidadCurriculo, tipo: "leccion" | "conversacion" = "leccion"): Perfil => {
  const resumen = { id: actual.id, clave: actual.clave, nivel: actual.nivel, titulo: actual.titulo };
  return {
    id: "p1",
    idioma: "it",
    modo: "desde_cero",
    niveles: { comprension_oral: null, expresion_oral: null, lectura: "A1", escritura: "A1", gramatica: "A1", vocabulario: "A1" },
    nivelGlobal: "A1",
    fechaUltimaEvaluacion: "2026-11-30T10:00:00Z",
    evaluacionPendiente: false,
    reevaluacionPendiente: false,
    proximaReevaluacion: null,
    unidadActual: { ...resumen, estado: actual.estado },
    sesionRecomendada: { tipo, unidad: tipo === "leccion" ? resumen : null },
    creadoEn: "2026-11-30T10:00:00Z",
  };
};

const detalle = (p: Perfil) => ({ perfil: p, erroresFrecuentes: [], vocabularioPendiente: 0, ultimaSesion: null, sesionEnCurso: null });

describe("PantallaCurriculo", () => {
  it("enseña las unidades por nivel con su estado y deja elegir otra", async () => {
    const usuario = userEvent.setup();
    const [primera, segunda, tercera] = UNIDADES as [UnidadCurriculo, UnidadCurriculo, UnidadCurriculo];
    let actual = segunda;
    const fetchFalso = simularApi({
      "GET /api/perfiles/p1/curriculo": () =>
        json({ unidadActualId: actual.id, unidades: UNIDADES.map((u) => (u.id === actual.id ? { ...u, estado: "en_curso" } : u)) }),
      "GET /api/perfiles/p1": () => json(detalle(perfil(actual))),
      "GET /api/idiomas": json({ idiomas: [{ codigo: "it", nombre: "Italiano", nombreNativo: "Italiano", modoPorDefecto: "desde_cero", categoriasError: [] }] }),
      "PUT /api/perfiles/p1/unidad-actual": () => {
        actual = { ...tercera, estado: "en_curso" };
        return json({ perfil: perfil(actual) });
      },
    });
    pintar(<PantallaCurriculo perfilId="p1" />);

    expect(await screen.findByRole("heading", { level: 1, name: "Tu currículo" })).toBeTruthy();
    expect(await screen.findByText("1 de 3 unidades completadas.")).toBeTruthy();
    const nivel = screen.getByRole("region", { name: /A1/ });
    const fichas = within(nivel).getAllByRole("listitem").filter((li) => li.querySelector("h3"));
    expect(fichas).toHaveLength(3);
    expect(within(fichas[0] as HTMLElement).getByText("Completada")).toBeTruthy();
    expect(within(fichas[0] as HTMLElement).getByRole("button", { name: "Repasar esta unidad" })).toBeTruthy();
    expect(within(fichas[1] as HTMLElement).getByText("Unidad actual")).toBeTruthy();
    expect((fichas[1] as HTMLElement).getAttribute("aria-current")).toBe("step");
    expect(within(fichas[1] as HTMLElement).queryByRole("button")).toBeNull();
    expect(within(fichas[2] as HTMLElement).getByText("Objetivo de La familia.")).toBeTruthy();
    expect(primera.estado).toBe("completada");

    await usuario.click(within(fichas[2] as HTMLElement).getByRole("button", { name: "Trabajar esta unidad" }));
    const aviso = await screen.findByRole("status");
    await waitFor(() => expect(within(aviso).getByText("La familia")).toBeTruthy());
    const put = fetchFalso.mock.calls.findIndex(([url, init]) => url === "/api/perfiles/p1/unidad-actual" && init?.method === "PUT");
    expect(cuerpoDeLlamada(fetchFalso, put)).toEqual({ unidadId: "u3" });
    expect(await within(aviso).findByRole("button", { name: /Lección: La familia/ })).toBeTruthy();
  });
});

describe("BotonSesionDeHoy", () => {
  it("dice qué toca hoy, abre esa sesión y ofrece la otra", async () => {
    const usuario = userEvent.setup();
    const fetchFalso = simularApi({
      "POST /api/sesiones": json({ sesion: { id: "s9", perfilId: "p1", tipo: "conversacion" }, mensajes: [] }, 201),
    });
    pintar(<BotonSesionDeHoy detalle={detalle(perfil(UNIDADES[1] as UnidadCurriculo))} conDescripcion />);
    expect(screen.getByText("Sesión de hoy")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Lección: Números" })).toBeTruthy();

    await usuario.click(screen.getByRole("button", { name: "O haz una conversación libre" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/sesion/s9"));
    expect(cuerpoDeLlamada(fetchFalso, 0)).toEqual({ perfilId: "p1", tipo: "conversacion" });
  });

  it("si toca la reevaluación: aviso con «Empezar», «Recordármelo en una semana» y la lección como alternativa", async () => {
    const usuario = userEvent.setup();
    const haceUnMes = new Date(Date.now() - 31 * 86_400_000).toISOString();
    const reevaluar: Perfil = {
      ...perfil(UNIDADES[1] as UnidadCurriculo),
      fechaUltimaEvaluacion: haceUnMes,
      reevaluacionPendiente: true,
      sesionRecomendada: { tipo: "evaluacion", unidad: null },
    };
    const fetchFalso = simularApi({
      "POST /api/perfiles/p1/reevaluacion/posponer": json({ perfil: { ...reevaluar, reevaluacionPendiente: false } }),
      "POST /api/sesiones": json({ sesion: { id: "s7", perfilId: "p1", tipo: "evaluacion" }, mensajes: [] }, 201),
    });
    pintar(<BotonSesionDeHoy detalle={detalle(reevaluar)} />);
    expect(screen.getByRole("heading", { name: "Ha pasado un mes: ¿vemos cuánto has avanzado?" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "O haz la lección: Números" })).toBeTruthy();

    await usuario.click(screen.getByRole("button", { name: "Recordármelo en una semana" }));
    await waitFor(() => expect(fetchFalso.mock.calls.some(([url, init]) => url === "/api/perfiles/p1/reevaluacion/posponer" && init?.method === "POST")).toBe(true));

    await usuario.click(screen.getByRole("button", { name: "Empezar" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/sesion/s7"));
    const abrir = fetchFalso.mock.calls.findIndex(([url]) => url === "/api/sesiones");
    expect(cuerpoDeLlamada(fetchFalso, abrir)).toEqual({ perfilId: "p1", tipo: "evaluacion" });
  });

  it("en perfeccionamiento toca conversación y la lección es la alternativa", () => {
    pintar(<BotonSesionDeHoy detalle={detalle({ ...perfil(UNIDADES[1] as UnidadCurriculo, "conversacion"), modo: "perfeccionamiento" })} />);
    expect(screen.getByRole("button", { name: "Conversación" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "O haz la lección: Números" })).toBeTruthy();
  });
});
