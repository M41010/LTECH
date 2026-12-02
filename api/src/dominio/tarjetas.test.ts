import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { repasar, tarjetaNueva } from "@nucleo/fsrs";
import { aplicarRepaso, aTarjeta, type FilaTarjeta, patronBusqueda } from "./tarjetas.js";

const AHORA = new Date("2026-12-02T18:00:00Z");

function fila(parcial: Partial<FilaTarjeta> = {}): FilaTarjeta {
  const t = tarjetaNueva(new Date("2026-12-01T10:00:00Z"));
  return {
    id: "c0ffee00-0000-4000-8000-000000000001",
    expresion: "to roll out",
    traduccion: "desplegar",
    ejemplo: "We rolled out the fix on Friday.",
    estado: t.estado,
    estabilidad: t.estabilidad,
    dificultad: t.dificultad,
    vence: t.vence,
    ultimo_repaso: t.ultimoRepaso,
    repeticiones: t.repeticiones,
    lapsos: t.lapsos,
    creada_en: new Date("2026-12-01T10:00:00Z"),
    ...parcial,
  };
}

describe("aplicarRepaso", () => {
  it("una tarjeta nueva con «Bien»: el resultado de repasar del núcleo y el registro con el estado anterior", () => {
    const r = aplicarRepaso(fila(), 3, AHORA);
    const esperado = repasar(tarjetaNueva(new Date("2026-12-01T10:00:00Z")), 3, AHORA);
    assert.deepEqual(r.tarjeta, esperado.tarjeta);
    assert.equal(r.tarjeta.estado, "repaso");
    assert.equal(r.intervaloDias, esperado.registro.intervaloDias);
    assert.deepEqual(r.registro, { nota: 3, repasadaEn: AHORA, estabilidadAntes: 0, dificultadAntes: 0, diasTranscurridos: 0 });
  });

  it("una tarjeta en repaso guarda la estabilidad, la dificultad y los días de antes", () => {
    const primera = aplicarRepaso(fila(), 3, AHORA).tarjeta;
    const enRepaso = fila({
      estado: primera.estado,
      estabilidad: primera.estabilidad,
      dificultad: primera.dificultad,
      vence: primera.vence,
      ultimo_repaso: primera.ultimoRepaso,
      repeticiones: primera.repeticiones,
    });
    const tresDiasDespues = new Date("2026-12-05T09:00:00Z");
    const r = aplicarRepaso(enRepaso, 1, tresDiasDespues);
    assert.equal(r.registro.estabilidadAntes, primera.estabilidad);
    assert.equal(r.registro.dificultadAntes, primera.dificultad);
    assert.equal(r.registro.diasTranscurridos, 3);
    assert.equal(r.tarjeta.estado, "reaprendiendo");
    assert.equal(r.tarjeta.lapsos, 1);
    assert.ok(r.intervaloDias < 1, "«Otra vez» vuelve al paso de reaprendizaje");
  });

  it("si el reloj va por detrás del último repaso, usa el último repaso en vez de fallar", () => {
    const despues = new Date(AHORA.getTime() + 5_000);
    const primera = aplicarRepaso(fila(), 1, despues).tarjeta;
    const aprendiendo = fila({
      estado: primera.estado,
      estabilidad: primera.estabilidad,
      dificultad: primera.dificultad,
      vence: primera.vence,
      ultimo_repaso: primera.ultimoRepaso,
      repeticiones: 1,
    });
    const r = aplicarRepaso(aprendiendo, 3, AHORA);
    assert.equal(r.registro.repasadaEn.getTime(), despues.getTime());
    assert.equal(r.registro.diasTranscurridos, 0);
  });

  it("no modifica la fila que recibe", () => {
    const original = fila();
    const copia = structuredClone(original);
    aplicarRepaso(original, 4, AHORA);
    assert.deepEqual(original, copia);
  });
});

describe("aTarjeta", () => {
  it("convierte las fechas a ISO y los nombres al contrato", () => {
    assert.deepEqual(aTarjeta(fila()), {
      id: "c0ffee00-0000-4000-8000-000000000001",
      expresion: "to roll out",
      traduccion: "desplegar",
      ejemplo: "We rolled out the fix on Friday.",
      estado: "nueva",
      vence: "2026-12-01T10:00:00.000Z",
      estabilidad: 0,
      dificultad: 0,
      ultimoRepaso: null,
      repeticiones: 0,
      lapsos: 0,
      creadaEn: "2026-12-01T10:00:00.000Z",
    });
  });
});

describe("patronBusqueda", () => {
  it("sin texto (o solo espacios), nada que buscar", () => {
    assert.equal(patronBusqueda(undefined), null);
    assert.equal(patronBusqueda("   "), null);
  });

  it("busca en cualquier parte y escapa los comodines de LIKE", () => {
    assert.equal(patronBusqueda(" roll "), "%roll%");
    assert.equal(patronBusqueda("50%_a\\b"), "%50\\%\\_a\\\\b%");
  });
});
