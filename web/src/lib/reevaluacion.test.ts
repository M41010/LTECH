import { describe, expect, it } from "vitest";
import {
  cambioNivel,
  compararEvaluaciones,
  DIAS_POSPONER_REEVALUACION,
  DIAS_REEVALUACION_POR_DEFECTO,
  nivelesDelHistorial,
  posponerHasta,
  proximaReevaluacion,
  reevaluacionPendiente,
  tiempoDesdeEvaluacion,
  tituloAvisoReevaluacion,
} from "./reevaluacion";
import type { Niveles } from "./tipos";

const DIA = 86_400_000;
const ULTIMA = new Date("2026-11-01T10:00:00Z");
const dias = (n: number) => new Date(ULTIMA.getTime() + n * DIA);

describe("cuándo toca la reevaluación", () => {
  const base = { fechaUltimaEvaluacion: ULTIMA, pospuestaHasta: null, dias: DIAS_REEVALUACION_POR_DEFECTO };

  it("a los 30 días de la última evaluación, ni un minuto antes", () => {
    expect(proximaReevaluacion(base)).toEqual(dias(30));
    expect(reevaluacionPendiente(base, new Date(dias(30).getTime() - 60_000))).toBe(false);
    expect(reevaluacionPendiente(base, dias(30))).toBe(true);
    expect(reevaluacionPendiente(base, dias(45))).toBe(true);
  });

  it("nunca sin una evaluación anterior: entonces toca la inicial", () => {
    expect(proximaReevaluacion({ ...base, fechaUltimaEvaluacion: null })).toBeNull();
    expect(reevaluacionPendiente({ ...base, fechaUltimaEvaluacion: null }, dias(400))).toBe(false);
  });

  it("el plazo es configurable", () => {
    expect(reevaluacionPendiente({ ...base, dias: 7 }, dias(7))).toBe(true);
    expect(reevaluacionPendiente({ ...base, dias: 60 }, dias(45))).toBe(false);
  });

  it("pospuesta, vuelve cuando acaba el aplazamiento", () => {
    const pospuesta = { ...base, pospuestaHasta: posponerHasta(dias(31)) };
    expect(pospuesta.pospuestaHasta).toEqual(dias(31 + DIAS_POSPONER_REEVALUACION));
    expect(reevaluacionPendiente(pospuesta, dias(35))).toBe(false);
    expect(reevaluacionPendiente(pospuesta, dias(38))).toBe(true);
    expect(proximaReevaluacion(pospuesta)).toEqual(dias(38));
  });

  it("un aplazamiento anterior al plazo no lo adelanta", () => {
    const vieja = { ...base, pospuestaHasta: dias(5) };
    expect(proximaReevaluacion(vieja)).toEqual(dias(30));
    expect(reevaluacionPendiente(vieja, dias(10))).toBe(false);
  });
});

describe("comparar evaluaciones", () => {
  const antes: Niveles = { comprension_oral: null, expresion_oral: "B1", lectura: "B2", escritura: "B1", gramatica: "B1", vocabulario: "B2" };
  const ahora: Niveles = { comprension_oral: null, expresion_oral: null, lectura: "C1", escritura: "B1", gramatica: "B2", vocabulario: "B1" };

  it("sube, igual o baja; no evaluada si esta vez falta; sin datos si faltaba antes", () => {
    expect(cambioNivel("A2", "B1")).toBe("sube");
    expect(cambioNivel("B1", "B1")).toBe("igual");
    expect(cambioNivel("C1", "B2")).toBe("baja");
    expect(cambioNivel(null, "B1")).toBe("sin_datos");
    expect(cambioNivel(null, null)).toBe("sin_datos");
    expect(cambioNivel("B1", null)).toBe("no_evaluada");
  });

  it("por destreza, en el orden del contrato, y el nivel global", () => {
    const comparacion = compararEvaluaciones(antes, ahora);
    expect(comparacion.anteriores).toBe(antes);
    expect(comparacion.destrezas).toEqual([
      { destreza: "comprension_oral", antes: null, ahora: null, cambio: "sin_datos" },
      { destreza: "expresion_oral", antes: "B1", ahora: null, cambio: "no_evaluada" },
      { destreza: "lectura", antes: "B2", ahora: "C1", cambio: "sube" },
      { destreza: "escritura", antes: "B1", ahora: "B1", cambio: "igual" },
      { destreza: "gramatica", antes: "B1", ahora: "B2", cambio: "sube" },
      { destreza: "vocabulario", antes: "B2", ahora: "B1", cambio: "baja" },
    ]);
    // Antes: B1 B1 B1 B2 B2 → B1. Ahora: B1 B1 B2 C1 → B1 (mediana hacia abajo).
    expect(comparacion.global).toEqual({ antes: "B1", ahora: "B1", cambio: "igual" });
  });
});

describe("niveles del perfil según el historial", () => {
  const conVoz: Niveles = { comprension_oral: null, expresion_oral: "B2", lectura: "B1", escritura: "B1", gramatica: "B1", vocabulario: "B1" };
  const sinVoz: Niveles = { comprension_oral: null, expresion_oral: null, lectura: "B2", escritura: "B2", gramatica: "B1", vocabulario: "B2" };

  it("los de la última y, en las orales que no midió, el último nivel que tuvieron", () => {
    expect(nivelesDelHistorial([sinVoz, conVoz])).toEqual({ ...sinVoz, expresion_oral: "B2" });
    expect(nivelesDelHistorial([sinVoz, sinVoz, conVoz])).toEqual({ ...sinVoz, expresion_oral: "B2" });
  });

  it("si la última mide la oral, manda la última (también si baja)", () => {
    expect(nivelesDelHistorial([{ ...sinVoz, expresion_oral: "B1" }, conVoz]).expresion_oral).toBe("B1");
  });

  it("las escritas no se heredan, y sin evaluaciones todo queda sin evaluar", () => {
    expect(nivelesDelHistorial([{ ...sinVoz, lectura: null }, conVoz]).lectura).toBeNull();
    expect(Object.values(nivelesDelHistorial([])).every((n) => n === null)).toBe(true);
  });
});

describe("textos del aviso", () => {
  it("cuenta el tiempo en días, semanas o meses", () => {
    expect(tiempoDesdeEvaluacion(ULTIMA, dias(1))).toBe("Ha pasado un día");
    expect(tiempoDesdeEvaluacion(ULTIMA, dias(5))).toBe("Han pasado 5 días");
    expect(tiempoDesdeEvaluacion(ULTIMA, dias(7))).toBe("Ha pasado una semana");
    expect(tiempoDesdeEvaluacion(ULTIMA, dias(21))).toBe("Han pasado 3 semanas");
    expect(tiempoDesdeEvaluacion(ULTIMA, dias(30))).toBe("Ha pasado un mes");
    expect(tiempoDesdeEvaluacion(ULTIMA, dias(37))).toBe("Ha pasado un mes");
    expect(tiempoDesdeEvaluacion(ULTIMA, dias(61))).toBe("Han pasado 2 meses");
  });

  it("el título que pide la interfaz", () => {
    expect(tituloAvisoReevaluacion(ULTIMA, dias(30))).toBe("Ha pasado un mes: ¿vemos cuánto has avanzado?");
  });
});
