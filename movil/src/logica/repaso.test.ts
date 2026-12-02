import { tarjetaNueva } from "@nucleo/fsrs";
import type { TarjetaVocabulario } from "@nucleo/tipos";
import { describe, expect, it } from "vitest";
import {
  accionTrasError,
  cuerpoRepaso,
  estadoInicialRepaso,
  formatearIntervalo,
  intervalosPorNota,
  reducirRepaso,
  repasadas,
  tarjetaActual,
} from "./repaso";

const AHORA = new Date("2026-12-02T10:00:00Z");

function tarjeta(id: string): TarjetaVocabulario {
  const fsrs = tarjetaNueva(AHORA);
  return {
    id,
    expresion: `expresión ${id}`,
    traduccion: "traducción",
    ejemplo: "ejemplo",
    estado: fsrs.estado,
    vence: fsrs.vence.toISOString(),
    estabilidad: fsrs.estabilidad,
    dificultad: fsrs.dificultad,
    ultimoRepaso: null,
    repeticiones: 0,
    lapsos: 0,
    creadaEn: AHORA.toISOString(),
  };
}

describe("repaso de tarjetas en la app", () => {
  it("pregunta → respuesta → enviando → siguiente, contando cada nota", () => {
    let estado = estadoInicialRepaso([tarjeta("a"), tarjeta("b")]);
    expect(estado.fase).toBe("pregunta");
    // No se puede contestar sin ver la respuesta.
    expect(reducirRepaso(estado, { tipo: "enviar", nota: 3 })).toBe(estado);
    estado = reducirRepaso(estado, { tipo: "mostrar" });
    estado = reducirRepaso(estado, { tipo: "enviar", nota: 3 });
    expect(estado).toMatchObject({ fase: "enviando", nota: 3 });
    // Un segundo toque mientras se envía no manda otro repaso.
    expect(reducirRepaso(estado, { tipo: "enviar", nota: 4 })).toBe(estado);
    estado = reducirRepaso(estado, { tipo: "repasada" });
    expect(tarjetaActual(estado)?.id).toBe("b");
    estado = reducirRepaso(reducirRepaso(reducirRepaso(estado, { tipo: "mostrar" }), { tipo: "enviar", nota: 1 }), { tipo: "repasada" });
    expect(estado.fase).toBe("fin");
    expect(tarjetaActual(estado)).toBeNull();
    expect(estado.recuento).toEqual({ 1: 1, 2: 0, 3: 1, 4: 0 });
    expect(repasadas(estado)).toBe(2);
  });

  it("un fallo deja la tarjeta con la respuesta a la vista para reintentar, con la misma nota u otra", () => {
    let estado = reducirRepaso(reducirRepaso(estadoInicialRepaso([tarjeta("a")]), { tipo: "mostrar" }), { tipo: "enviar", nota: 2 });
    estado = reducirRepaso(estado, { tipo: "fallo", mensaje: "Sin conexión." });
    expect(estado).toMatchObject({ fase: "fallo", fallo: "Sin conexión.", nota: 2 });
    estado = reducirRepaso(estado, { tipo: "enviar", nota: 4 });
    expect(estado).toMatchObject({ fase: "enviando", nota: 4, fallo: null });
  });

  it("qué hacer con cada error: ya repasada cuenta, 404 se salta, el resto es un fallo", () => {
    expect(accionTrasError("tarjeta_ya_repasada", 409, "x")).toEqual({ tipo: "repasada" });
    expect(accionTrasError("no_encontrado", 404, "x")).toEqual({ tipo: "omitida" });
    expect(accionTrasError("sin_conexion", 0, "Sin conexión.")).toEqual({ tipo: "fallo", mensaje: "Sin conexión." });
    let estado = reducirRepaso(reducirRepaso(estadoInicialRepaso([tarjeta("a")]), { tipo: "mostrar" }), { tipo: "enviar", nota: 3 });
    estado = reducirRepaso(estado, accionTrasError("no_encontrado", 404, "x"));
    expect(estado).toMatchObject({ fase: "fin", omitidas: 1 });
    expect(repasadas(estado)).toBe(0);
  });

  it("una tanda vacía empieza terminada", () => {
    expect(estadoInicialRepaso([]).fase).toBe("fin");
  });

  it("el cuerpo del repaso lleva el vence que se vio", () => {
    const t = tarjeta("a");
    expect(cuerpoRepaso(t, 3)).toEqual({ nota: 3, venceVisto: t.vence });
  });

  it("intervalos por nota crecientes y en texto legible", () => {
    const intervalos = intervalosPorNota(tarjeta("a"), AHORA);
    expect(intervalos).not.toBeNull();
    expect(intervalos![1]).toBeLessThanOrEqual(intervalos![3]);
    expect(intervalos![3]).toBeLessThanOrEqual(intervalos![4]);
    expect(formatearIntervalo(10 / 1440)).toBe("10 min");
    expect(formatearIntervalo(0.25)).toBe("6 h");
    expect(formatearIntervalo(1)).toBe("1 día");
    expect(formatearIntervalo(12)).toBe("12 días");
    expect(formatearIntervalo(91)).toBe("3 meses");
    expect(formatearIntervalo(547)).toBe("1,5 años");
    expect(formatearIntervalo(Number.NaN)).toBe("");
  });

  it("con datos imposibles, sin intervalos en vez de romper", () => {
    expect(intervalosPorNota({ ...tarjeta("a"), vence: "no es una fecha", estado: "repaso", estabilidad: -1 }, AHORA)).toBeNull();
  });
});
