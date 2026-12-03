// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AnchorHTMLAttributes } from "react";
import { describe, expect, it, vi } from "vitest";
import { desdeDePeriodo, hoyEnZona, sumarDias, zonaDelNavegador } from "@/cliente/progreso";
import type { Progreso } from "@/lib/progreso";
import type { Idioma, Perfil } from "@/lib/tipos";
import { json, pintar, simularApi } from "@/pruebas/utilidades";
import { PantallaProgreso } from "./PantallaProgreso";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ href, ...resto }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...resto} />,
}));

const HOY = "2026-12-02";
const NIVELES_A2 = { comprension_oral: null, expresion_oral: null, lectura: "A2", escritura: "A2", gramatica: "A2", vocabulario: "A2" } as const;
const NIVELES_B1 = { ...NIVELES_A2, lectura: "B1", gramatica: "B1", vocabulario: "B1" } as const;

const PERFIL: Perfil = {
  id: "p1",
  idioma: "en",
  modo: "perfeccionamiento",
  niveles: NIVELES_B1,
  nivelGlobal: "B1",
  fechaUltimaEvaluacion: "2026-11-20T10:00:00Z",
  evaluacionPendiente: false,
  reevaluacionPendiente: false,
  proximaReevaluacion: null,
  unidadActual: null,
  sesionRecomendada: { tipo: "conversacion", unidad: null },
  creadoEn: "2026-06-01T10:00:00Z",
};

const IDIOMAS: Idioma[] = [
  {
    codigo: "en",
    nombre: "Inglés",
    nombreNativo: "English",
    modoPorDefecto: "perfeccionamiento",
    categoriasError: [
      { clave: "tiempos-verbales", nombre: "Tiempos verbales", descripcion: "" },
      { clave: "preposiciones", nombre: "Preposiciones", descripcion: "" },
    ],
  },
];

const dias90 = <T,>(datos: (dia: string, i: number) => T) => Array.from({ length: 90 }, (_, i) => datos(sumarDias(HOY, i - 89), i));

const PROGRESO: Progreso = {
  zona: "Europe/Madrid",
  hoy: HOY,
  desde: "2026-06-02",
  actividad: {
    racha: { actual: 3, maxima: 5, hoy: true, ultimoDia: HOY },
    totalSesiones: 12,
    totalMinutos: 315,
    dias: dias90((dia, i) => (i >= 87 ? { dia, sesiones: 1, minutos: 25 } : i === 60 ? { dia, sesiones: 2, minutos: 70 } : { dia, sesiones: 0, minutos: 0 })),
  },
  niveles: [
    { fecha: "2026-06-01T10:00:00Z", tipo: "inicial", niveles: NIVELES_A2, global: "A2" },
    { fecha: "2026-11-20T10:00:00Z", tipo: "reevaluacion", niveles: NIVELES_B1, global: "B1" },
  ],
  errores: {
    activos: 4,
    superados: 2,
    semanas: [
      { semana: "2026-11-09", activos: 2, superados: 0 },
      { semana: "2026-11-16", activos: 5, superados: 1 },
      { semana: "2026-11-23", activos: 4, superados: 2 },
      { semana: "2026-11-30", activos: 4, superados: 2 },
    ],
    categorias: [
      { categoria: "tiempos-verbales", apariciones: 9, errores: 3 },
      { categoria: "preposiciones", apariciones: 2, errores: 1 },
    ],
    superadosRecientes: [{ id: "e1", clavePatron: "en.depend-on", categoria: "preposiciones", vecesVisto: 3, superadoEn: "2026-11-28T10:00:00Z" }],
  },
  vocabulario: {
    total: 10,
    porEstado: { nueva: 4, aprendiendo: 1, repaso: 5, reaprendiendo: 0 },
    repasos: 8,
    aciertos: 6,
    tasaAcierto: 0.75,
    repasosPorDia: dias90((dia, i) => (i === 88 ? { dia, repasos: 5, aciertos: 4 } : i === 89 ? { dia, repasos: 3, aciertos: 2 } : { dia, repasos: 0, aciertos: 0 })),
  },
};

const VACIO: Progreso = {
  ...PROGRESO,
  actividad: { racha: { actual: 0, maxima: 0, hoy: false, ultimoDia: null }, totalSesiones: 0, totalMinutos: 0, dias: dias90((dia) => ({ dia, sesiones: 0, minutos: 0 })) },
  niveles: [],
  errores: { activos: 0, superados: 0, semanas: [{ semana: "2026-11-30", activos: 0, superados: 0 }], categorias: [], superadosRecientes: [] },
  vocabulario: { total: 0, porEstado: { nueva: 0, aprendiendo: 0, repaso: 0, reaprendiendo: 0 }, repasos: 0, aciertos: 0, tasaAcierto: null, repasosPorDia: [] },
};

/** La ruta que pide la pantalla para un periodo (la zona la quita `simularApi`). */
const ruta = (periodo: "3m" | "6m" | "1a" | "todo") => {
  const desde = desdeDePeriodo(periodo, hoyEnZona(zonaDelNavegador()));
  return `GET /api/perfiles/p1/progreso${desde ? `?desde=${desde}` : ""}`;
};

const BASE = {
  "GET /api/perfiles/p1": json({ perfil: PERFIL, erroresFrecuentes: [], vocabularioPendiente: 0, ultimaSesion: null, sesionEnCurso: null, racha: PROGRESO.actividad.racha }),
  "GET /api/idiomas": json({ idiomas: IDIOMAS }),
};

describe("PantallaProgreso", () => {
  it("pinta la racha, el calendario, el nivel, los errores y el vocabulario con sus alternativas en texto", async () => {
    simularApi({ ...BASE, [ruta("6m")]: json(PROGRESO) });
    pintar(<PantallaProgreso perfilId="p1" />);

    const constancia = await screen.findByRole("region", { name: "Constancia" });
    expect(within(constancia).getByText("Racha actual").closest("div")?.textContent).toContain("3 días");
    expect(within(constancia).getByText("3 días seguidos, hoy incluido.")).toBeTruthy();
    expect(within(constancia).getByText("Racha máxima").closest("div")?.textContent).toContain("5 días");
    expect(within(constancia).getByText("Tiempo practicando").closest("div")?.textContent).toContain("5 h 15 min");
    expect(within(constancia).getByText(/4 días con sesión de los últimos 90, 2 h 25 min en total/)).toBeTruthy();
    // Una celda por día; los días con sesión, con el color de su nivel.
    const celdas = constancia.querySelectorAll("rect[data-dia]");
    expect(celdas).toHaveLength(90);
    expect(constancia.querySelector(`rect[data-dia="${HOY}"]`)?.getAttribute("fill")).toBe("var(--calor-2)");
    expect(constancia.querySelector(`rect[data-dia="${sumarDias(HOY, -29)}"]`)?.getAttribute("fill")).toBe("var(--calor-4)");

    const nivel = screen.getByRole("region", { name: "Nivel" });
    const [global] = within(nivel).getAllByRole("figure");
    expect(global?.textContent).toContain("Nivel global");
    expect(global?.textContent).toContain("Ahora B1");
    expect(within(nivel).getByText(/Sin evaluar en este periodo: comprensión oral, expresión oral/)).toBeTruthy();
    // Las reevaluaciones se distinguen (rombo hueco) y la leyenda lo explica.
    expect(within(nivel).getByText("Evaluación inicial", { selector: "p > span" })).toBeTruthy();
    expect(within(nivel).getByText("Reevaluación", { selector: "p > span" })).toBeTruthy();
    expect(global?.querySelectorAll("svg[width] > circle[r]").length).toBe(1);
    expect(global?.querySelectorAll("svg[width] > path[fill='var(--superficie)']").length).toBe(1);
    const tablaNiveles = within(nivel).getByRole("table", { name: "Evaluaciones: nivel global y por destreza" });
    expect(within(tablaNiveles).getAllByRole("row")).toHaveLength(3);
    // La tabla se desplaza dentro de su caja, enfocable con el teclado y con el mismo nombre que la tabla.
    const cajaTabla = within(nivel).getByRole("region", { name: "Evaluaciones: nivel global y por destreza" });
    expect(cajaTabla.getAttribute("tabindex")).toBe("0");
    expect(cajaTabla.contains(tablaNiveles)).toBe(true);

    const errores = screen.getByRole("region", { name: "Errores" });
    expect(within(errores).getByText("Activos ahora").closest("div")?.textContent).toContain("4");
    expect(within(errores).getByRole("list", { name: /Categorías de error/ })?.textContent).toContain("Tiempos verbales9 veces · 3 patrones");
    expect(within(errores).getByText("depend on")).toBeTruthy();
    expect(within(errores).getByRole("link", { name: "Ver todos los errores" })?.getAttribute("href")).toBe("/perfiles/p1/errores");

    const vocabulario = screen.getByRole("region", { name: "Vocabulario" });
    expect(within(vocabulario).getByText("Tasa de acierto").closest("div")?.textContent).toContain("75 %");
    expect(within(vocabulario).getByText("6 de 8 repasos con «Bien» o «Fácil»")).toBeTruthy();
    expect(within(vocabulario).getByRole("list", { name: "Tarjetas por estado de repaso" })?.textContent).toContain("En repaso5 (50 %)");
  });

  it("el teclado recorre el calendario y las semanas de errores y anuncia lo mismo que el tooltip", async () => {
    const usuario = userEvent.setup();
    simularApi({ ...BASE, [ruta("6m")]: json(PROGRESO) });
    pintar(<PantallaProgreso perfilId="p1" />);

    const mapa = await screen.findByRole("group", { name: /Mapa de actividad/ });
    act(() => mapa.focus());
    // Al enfocar, el último día (hoy); a la izquierda, la semana anterior.
    expect(within(mapa).getByText(/miércoles, 2 de diciembre: 1 sesión · 25 min\./)).toBeTruthy();
    await usuario.keyboard("{ArrowLeft}");
    expect(within(mapa).getByText(/miércoles, 25 de noviembre: Sin sesiones\./)).toBeTruthy();
    await usuario.keyboard("{ArrowUp}");
    expect(within(mapa).getByText("martes, 24 de noviembre: Sin sesiones.")).toBeTruthy();

    const errores = screen.getByRole("group", { name: /Errores activos y superados por semana/ });
    act(() => errores.focus());
    await usuario.keyboard("{Home}");
    expect(within(errores).getByText("semana del 9 nov: 2 activos, 0 superados.")).toBeTruthy();

    // Con el ratón, el tooltip de una celda.
    fireEvent.pointerEnter(mapa.querySelector(`rect[data-dia="${sumarDias(HOY, -29)}"]`)!);
    expect(within(mapa).getByText("2 sesiones · 1 h 10 min")).toBeTruthy();
  });

  it("al cambiar de periodo pide el nuevo y, mientras llega, deja el anterior", async () => {
    const usuario = userEvent.setup();
    const fetchFalso = simularApi({ ...BASE, [ruta("6m")]: json(PROGRESO), [ruta("todo")]: json({ ...PROGRESO, desde: null }) });
    pintar(<PantallaProgreso perfilId="p1" />);
    await screen.findByRole("region", { name: "Nivel" });

    await usuario.click(screen.getByRole("radio", { name: "Todo" }));
    await waitFor(() => expect(fetchFalso.mock.calls.some(([url]) => /\/progreso\?zona=[^&]+$/.test(String(url)))).toBe(true));
    expect((screen.getByRole("radio", { name: "Todo" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByRole("region", { name: "Nivel" })).toBeTruthy();
  });

  it("sin nada todavía: invita a hacer la primera sesión", async () => {
    simularApi({ ...BASE, [ruta("6m")]: json(VACIO) });
    pintar(<PantallaProgreso perfilId="p1" />);
    expect(await screen.findByText("Haz tu primera sesión para empezar a ver tu progreso")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Ir a la sesión de hoy" })?.getAttribute("href")).toBe("/perfiles/p1");
    expect(screen.queryByRole("region", { name: "Constancia" })).toBeNull();
  });

  it("si falla, enseña el mensaje de la API y deja reintentar", async () => {
    simularApi({ ...BASE, [ruta("6m")]: json({ error: { codigo: "datos_invalidos", mensaje: "La zona horaria debe ser un nombre IANA." } }, 400) });
    pintar(<PantallaProgreso perfilId="p1" />);
    expect(await screen.findByText("La zona horaria debe ser un nombre IANA.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeTruthy();
  });
});
