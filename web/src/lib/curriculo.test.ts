import { describe, expect, it } from "vitest";
import { ordenarUnidades, siguienteUnidad, unidadesPendientes, type Unidad } from "./curriculo";

const u = (clave: string, nivel: Unidad["nivel"], orden: number): Unidad => ({ clave, nivel, orden, titulo: clave });

// Desordenadas a propósito.
const UNIDADES: Unidad[] = [
  u("b1-opinar", "B1", 1),
  u("a1-saludar", "A1", 1),
  u("a2-pasado", "A2", 1),
  u("a1-numeros", "A1", 2),
  u("a1-familia", "A1", 3),
  u("c1-matices", "C1", 1),
];

describe("ordenarUnidades", () => {
  it("ordena por nivel y luego por orden, sin tocar la lista original", () => {
    const original = [...UNIDADES];
    expect(ordenarUnidades(UNIDADES).map((x) => x.clave)).toEqual([
      "a1-saludar",
      "a1-numeros",
      "a1-familia",
      "a2-pasado",
      "b1-opinar",
      "c1-matices",
    ]);
    expect(UNIDADES).toEqual(original);
  });

  it("desempata por clave si dos unidades tienen el mismo nivel y orden", () => {
    const empate = [u("b", "A1", 1), u("a", "A1", 1)];
    expect(ordenarUnidades(empate).map((x) => x.clave)).toEqual(["a", "b"]);
  });
});

describe("siguienteUnidad", () => {
  it("sin progreso, la primera de A1", () => {
    expect(siguienteUnidad(UNIDADES, { completadas: [] })?.clave).toBe("a1-saludar");
  });

  it("salta las completadas, aunque no se hayan hecho en orden", () => {
    expect(siguienteUnidad(UNIDADES, { completadas: ["a1-saludar", "a1-familia"] })?.clave).toBe("a1-numeros");
    expect(siguienteUnidad(UNIDADES, { completadas: new Set(["a1-saludar", "a1-numeros", "a1-familia"]) })?.clave).toBe(
      "a2-pasado",
    );
  });

  it("con nivel, empieza en ese nivel y da por sabidos los inferiores", () => {
    expect(siguienteUnidad(UNIDADES, { completadas: [], nivel: "B1" })?.clave).toBe("b1-opinar");
    // Si no hay unidades de su nivel, la siguiente por encima.
    expect(siguienteUnidad(UNIDADES, { completadas: [], nivel: "B2" })?.clave).toBe("c1-matices");
    expect(siguienteUnidad(UNIDADES, { completadas: [], nivel: null })?.clave).toBe("a1-saludar");
  });

  it("null si no queda ninguna o no hay unidades", () => {
    expect(siguienteUnidad(UNIDADES, { completadas: UNIDADES.map((x) => x.clave) })).toBeNull();
    expect(siguienteUnidad(UNIDADES, { completadas: [], nivel: "C2" })).toBeNull();
    expect(siguienteUnidad([], { completadas: [] })).toBeNull();
  });

  it("ignora claves completadas que no existen", () => {
    expect(siguienteUnidad(UNIDADES, { completadas: ["no-existe"] })?.clave).toBe("a1-saludar");
  });
});

describe("unidadesPendientes", () => {
  it("devuelve las que quedan en orden", () => {
    expect(unidadesPendientes(UNIDADES, { completadas: ["a1-saludar"], nivel: "A1" }).map((x) => x.clave)).toEqual([
      "a1-numeros",
      "a1-familia",
      "a2-pasado",
      "b1-opinar",
      "c1-matices",
    ]);
  });
});
