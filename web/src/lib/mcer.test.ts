import { describe, expect, it } from "vitest";
import {
  compararNiveles,
  DESCRIPCIONES_NIVEL,
  esNivelMcer,
  indiceNivel,
  nivelGlobal,
  NOMBRES_DESTREZA,
  PROPORCION_ESPANOL_POR_DEFECTO,
  proporcionExplicacionEnEspanol,
  siguienteNivel,
} from "./mcer";
import { DESTREZAS, NIVELES_MCER, type Niveles, type NivelMcer } from "./tipos";

const SIN_EVALUAR: Niveles = {
  comprension_oral: null,
  expresion_oral: null,
  lectura: null,
  escritura: null,
  gramatica: null,
  vocabulario: null,
};

describe("orden de los niveles", () => {
  it("A1 < A2 < B1 < B2 < C1 < C2", () => {
    expect(NIVELES_MCER.map(indiceNivel)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(compararNiveles("A1", "C2")).toBeLessThan(0);
    expect(compararNiveles("B2", "B1")).toBeGreaterThan(0);
    expect(compararNiveles("C1", "C1")).toBe(0);
    const desordenados: NivelMcer[] = ["C1", "A2", "B2", "A1", "C2", "B1"];
    expect([...desordenados].sort(compararNiveles)).toEqual([...NIVELES_MCER]);
  });

  it("reconoce los niveles válidos y nada más", () => {
    for (const nivel of NIVELES_MCER) expect(esNivelMcer(nivel)).toBe(true);
    for (const valor of ["a1", "D1", "", null, undefined, 1, {}]) expect(esNivelMcer(valor)).toBe(false);
  });
});

describe("siguienteNivel", () => {
  it("da el siguiente y null después de C2", () => {
    expect(siguienteNivel("A1")).toBe("A2");
    expect(siguienteNivel("B2")).toBe("C1");
    expect(siguienteNivel("C2")).toBeNull();
  });
});

describe("nivelGlobal", () => {
  it("null si no hay ninguna destreza evaluada", () => {
    expect(nivelGlobal(SIN_EVALUAR)).toBeNull();
    expect(nivelGlobal({})).toBeNull();
  });

  it("con una sola destreza, esa", () => {
    expect(nivelGlobal({ ...SIN_EVALUAR, lectura: "B2" })).toBe("B2");
  });

  it("con un número impar de destrezas, la mediana", () => {
    expect(nivelGlobal({ ...SIN_EVALUAR, lectura: "C1", escritura: "A2", gramatica: "B1" })).toBe("B1");
  });

  it("con un número par, el menor de los dos centrales (redondeo hacia abajo)", () => {
    // Fase 1: cuatro destrezas evaluadas, las orales a null.
    expect(nivelGlobal({ ...SIN_EVALUAR, lectura: "C1", escritura: "B1", gramatica: "B2", vocabulario: "B2" })).toBe("B2");
    expect(nivelGlobal({ ...SIN_EVALUAR, lectura: "B2", escritura: "B1" })).toBe("B1");
  });

  it("una destreza muy desviada no arrastra el nivel global", () => {
    expect(nivelGlobal({ ...SIN_EVALUAR, lectura: "C2", escritura: "B1", gramatica: "B1", vocabulario: "B1", expresion_oral: "A1" })).toBe(
      "B1",
    );
  });

  it("con las seis evaluadas", () => {
    const todas: Niveles = {
      comprension_oral: "A2",
      expresion_oral: "A1",
      lectura: "B2",
      escritura: "B1",
      gramatica: "B1",
      vocabulario: "C1",
    };
    expect(nivelGlobal(todas)).toBe("B1");
  });

  it("ignora valores que no son niveles", () => {
    const raro = { ...SIN_EVALUAR, lectura: "Z9" as NivelMcer, escritura: "A2" as NivelMcer };
    expect(nivelGlobal(raro)).toBe("A2");
  });
});

describe("textos en español", () => {
  it("cada destreza y cada nivel tienen nombre", () => {
    for (const d of DESTREZAS) expect(NOMBRES_DESTREZA[d]).toMatch(/\S/);
    for (const n of NIVELES_MCER) {
      expect(DESCRIPCIONES_NIVEL[n].nombre).toMatch(/\S/);
      expect(DESCRIPCIONES_NIVEL[n].descripcion).toMatch(/\S/);
    }
  });
});

describe("proporcionExplicacionEnEspanol", () => {
  it("usa los valores por defecto", () => {
    expect(NIVELES_MCER.map((n) => proporcionExplicacionEnEspanol(n))).toEqual([0.9, 0.7, 0.4, 0.15, 0, 0]);
  });

  it("decrece (o se mantiene) al subir de nivel", () => {
    const valores = NIVELES_MCER.map((n) => PROPORCION_ESPANOL_POR_DEFECTO[n]);
    for (let i = 1; i < valores.length; i++) expect(valores[i]).toBeLessThanOrEqual(valores[i - 1]);
  });

  it("sin nivel (sin evaluar) se trata como A1", () => {
    expect(proporcionExplicacionEnEspanol(null)).toBe(0.9);
  });

  it("el idioma puede ajustar algunos niveles; el resto, por defecto", () => {
    const config = { A1: 1, B1: 0.5 };
    expect(proporcionExplicacionEnEspanol("A1", config)).toBe(1);
    expect(proporcionExplicacionEnEspanol("B1", config)).toBe(0.5);
    expect(proporcionExplicacionEnEspanol("A2", config)).toBe(0.7);
  });

  it("siempre entre 0 y 1, e ignora valores no numéricos", () => {
    expect(proporcionExplicacionEnEspanol("A1", { A1: 3 })).toBe(1);
    expect(proporcionExplicacionEnEspanol("C1", { C1: -0.5 })).toBe(0);
    expect(proporcionExplicacionEnEspanol("A2", { A2: Number.NaN })).toBe(0.7);
    expect(proporcionExplicacionEnEspanol("A2", { A2: "mucho" as unknown as number })).toBe(0.7);
  });
});
