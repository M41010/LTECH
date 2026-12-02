// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { compararEvaluaciones } from "@/lib/reevaluacion";
import type { Analisis, CategoriaError, ErrorRegistrado, Evaluacion } from "@/lib/tipos";
import { ResumenConversacion } from "./ResumenConversacion";
import { ResumenEvaluacion } from "./ResumenEvaluacion";
import { ResumenLeccion } from "./ResumenLeccion";

afterEach(cleanup);

describe("ResumenLeccion", () => {
  const SALUDOS = { id: "u1", clave: "a1-01", nivel: "A1" as const, titulo: "Saludos y presentaciones" };
  const NUMEROS = { id: "u2", clave: "a1-02", nivel: "A1" as const, titulo: "Números y datos personales" };

  it("objetivos cumplidos: por qué y la unidad que viene", () => {
    render(
      <ResumenLeccion
        perfilId="p1"
        leccion={{ unidad: SALUDOS, objetivosCumplidos: true, porQue: "Se ha presentado **sin ayuda**.", unidadSiguiente: NUMEROS }}
      />,
    );
    expect(screen.getByRole("heading", { name: "Objetivos de la unidad cumplidos" })).toBeTruthy();
    expect(screen.getByText("sin ayuda").tagName).toBe("STRONG");
    expect(screen.getByText("Siguiente unidad: Números y datos personales (A1).")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Ver el currículo" }).getAttribute("href")).toBe("/perfiles/p1/curriculo");
  });

  it("sin cumplir: se repite la misma unidad", () => {
    render(<ResumenLeccion leccion={{ unidad: SALUDOS, objetivosCumplidos: false, porQue: "Apenas ha practicado.", unidadSiguiente: SALUDOS }} />);
    expect(screen.getByRole("heading", { name: "Objetivos de la unidad aún sin cumplir" })).toBeTruthy();
    expect(screen.getByText("Siguiente lección: repetir «Saludos y presentaciones».")).toBeTruthy();
  });

  it("con el currículo terminado, lo dice", () => {
    render(<ResumenLeccion leccion={{ unidad: SALUDOS, objetivosCumplidos: true, porQue: "Bien.", unidadSiguiente: null }} />);
    expect(screen.getByText(/Has terminado todas las unidades/)).toBeTruthy();
  });
});

const ANALISIS: Analisis = {
  resumen: "Hablamos de tu semana en el trabajo y de un **incidente** de seguridad.",
  tareaManana: "Escribe tres frases con *present perfect* sobre lo que has hecho hoy.",
  puntosFuertes: ["Buen uso de *phrasal verbs* técnicos.", "Respuestas largas y bien hiladas."],
  errores: [
    {
      clavePatron: "en.present-perfect-vs-past-simple",
      categoria: "tiempos-verbales",
      dicho: "I live here since 2019",
      correccion: "I've been living here since 2019",
      explicacion: "Con *since* se usa el present perfect continuous.",
      gravedad: "repetido",
      nuevo: false,
    },
    {
      clavePatron: "en.actually-actualmente",
      categoria: "falsos-amigos",
      dicho: "Actually I work in Madrid",
      correccion: "Currently I work in Madrid",
      explicacion: "*Actually* significa «en realidad».",
      gravedad: "cambia_sentido",
      nuevo: true,
    },
  ],
  expresionesNuevas: [{ expresion: "to roll out", traduccion: "desplegar", ejemplo: "We rolled out the patch on Friday." }],
  erroresSuperados: ["en.depend-of"],
};

const CATEGORIAS: CategoriaError[] = [{ clave: "falsos-amigos", nombre: "Falsos amigos", descripcion: "" }];

const SUPERADO: ErrorRegistrado = {
  id: "e1",
  categoria: "preposiciones",
  clavePatron: "en.depend-of",
  dicho: "depend of",
  correccion: "depend on",
  explicacion: "",
  vecesVisto: 4,
  primeraVez: "2026-11-01T10:00:00Z",
  ultimaVez: "2026-11-20T10:00:00Z",
  estado: "superado",
};

describe("ResumenConversacion", () => {
  it("pinta el resumen con su énfasis y la tarea para mañana", () => {
    render(<ResumenConversacion analisis={ANALISIS} categorias={CATEGORIAS} superados={[SUPERADO]} lang="en" />);
    expect(screen.getByText("incidente").tagName).toBe("STRONG");
    const tarea = screen.getByRole("region", { name: "Tarea para mañana" });
    expect(tarea.textContent).toContain("Escribe tres frases con present perfect");
    expect(within(tarea).getByText("present perfect").tagName).toBe("EM");
  });

  it("cada error: lo dicho tachado, la corrección, la explicación, la gravedad y si es nuevo", () => {
    render(<ResumenConversacion analisis={ANALISIS} categorias={CATEGORIAS} lang="en" />);
    const errores = screen.getByRole("region", { name: /Errores de esta sesión/ });
    const items = within(errores).getAllByRole("listitem");
    expect(items).toHaveLength(2);

    const [repetido, nuevo] = items;
    expect(repetido.querySelector("del")?.textContent).toBe("Dijiste: I live here since 2019");
    expect(repetido.querySelector("ins")?.textContent).toBe("Corrección: I've been living here since 2019");
    expect(repetido.textContent).toContain("Repetido");
    expect(repetido.textContent).toContain("Ya te había pasado");
    // Sin categoría conocida, la clave legible.
    expect(repetido.textContent).toContain("Tiempos verbales");

    expect(nuevo.textContent).toContain("Falsos amigos");
    expect(nuevo.textContent).toContain("Cambia el sentido");
    expect(nuevo.textContent).toContain("Nuevo");
    expect(within(nuevo).getByText("Actually").tagName).toBe("EM");
  });

  it("puntos fuertes, expresiones nuevas y errores superados", () => {
    render(<ResumenConversacion analisis={ANALISIS} categorias={CATEGORIAS} superados={[SUPERADO]} lang="en" />);
    expect(screen.getByRole("region", { name: "Lo que has hecho bien" }).textContent).toContain("Respuestas largas");
    const expresiones = screen.getByRole("region", { name: /Expresiones nuevas/ });
    expect(expresiones.textContent).toContain("to roll out");
    expect(expresiones.textContent).toContain("desplegar");
    expect(expresiones.textContent).toContain("We rolled out the patch on Friday.");
    const superados = screen.getByRole("region", { name: /Errores superados/ });
    expect(superados.textContent).toContain("depend of");
    expect(superados.textContent).toContain("depend on");
  });

  it("sin errores, lo celebra; sin superados ni expresiones, no hay sección", () => {
    render(
      <ResumenConversacion analisis={{ ...ANALISIS, errores: [], expresionesNuevas: [], erroresSuperados: [] }} />,
    );
    expect(screen.getByText("Ni uno. Así da gusto.")).toBeTruthy();
    expect(screen.queryByRole("region", { name: /Expresiones nuevas/ })).toBeNull();
    expect(screen.queryByRole("region", { name: /Errores superados/ })).toBeNull();
    expect(screen.queryByText(/Pronunciación/)).toBeNull();
  });

  it("con notas de pronunciación (sesión por voz), las enseña como pistas", () => {
    render(<ResumenConversacion analisis={{ ...ANALISIS, pronunciacion: ["Puede que «*coffee*» no se entendiera bien."] }} />);
    expect(screen.getByText("Pronunciación (por voz)")).toBeTruthy();
    expect(screen.getByText(/Son pistas, no errores seguros/)).toBeTruthy();
    expect(screen.getByText("coffee").tagName).toBe("EM");
  });
});

describe("ResumenEvaluacion", () => {
  const EVALUACION: Evaluacion = {
    id: "ev1",
    tipo: "inicial",
    niveles: {
      comprension_oral: null,
      expresion_oral: null,
      lectura: "C1",
      escritura: "B2",
      gramatica: "B1",
      vocabulario: "B2",
    },
    justificacion: "Lee con soltura textos técnicos; la gramática flojea en los tiempos perfectos.",
    comparacion: null,
    creadaEn: "2026-12-02T10:30:00Z",
  };

  it("en una reevaluación: antes → ahora por destreza, con flecha y palabra, y el comentario", () => {
    const anteriores = { ...EVALUACION.niveles, lectura: "B2" as const, vocabulario: "C1" as const };
    render(
      <ResumenEvaluacion
        evaluacion={{
          ...EVALUACION,
          tipo: "reevaluacion",
          comparacion: {
            ...compararEvaluaciones(anteriores, EVALUACION.niveles),
            comentario: "Has avanzado en lectura: explicaste **el texto** sin ayuda.",
          },
        }}
      />,
    );
    const cambios = screen.getByRole("region", { name: "Qué ha cambiado" });
    const filas = within(cambios).getAllByRole("row");
    const fila = (nombre: string) => filas.find((f) => f.textContent?.startsWith(nombre))?.textContent;
    expect(fila("Comprensión lectora")).toBe("Comprensión lectoraB2ahoraC1sube");
    expect(fila("Gramática")).toBe("GramáticaB1ahoraB1se mantiene");
    expect(fila("Vocabulario")).toBe("VocabularioC1ahoraB2baja");
    expect(fila("Nivel global")).toBe("Nivel globalB2ahoraB2se mantiene");
    // Las orales, sin nivel ni antes ni ahora, no salen.
    expect(fila("Comprensión oral")).toBeUndefined();
    expect(within(cambios).getByText("el texto").tagName).toBe("STRONG");
    expect(screen.queryByRole("region", { name: "Nivel por destreza" })).toBeNull();
  });

  it("nivel global (mediana hacia abajo), por destreza con las orales pendientes de voz y la justificación", () => {
    render(<ResumenEvaluacion evaluacion={EVALUACION} />);
    // B1, B2, B2, C1 → mediana hacia abajo: B2.
    expect(screen.getByText("Nivel global", { exact: false, selector: ".sr-only" }).parentElement?.textContent).toBe("Nivel global B2");
    const destrezas = screen.getByRole("region", { name: "Nivel por destreza" });
    expect(destrezas.textContent).toContain("Comprensión lectoraC1");
    expect(destrezas.textContent).toContain("Expresión oralpendiente de voz");
    expect(destrezas.textContent).toContain("Comprensión oralpendiente de voz");
    expect(screen.getByRole("region", { name: "Por qué" }).textContent).toContain("tiempos perfectos");
  });
});
