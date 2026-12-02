import { describe, expect, it } from "vitest";
import type { Evaluacion } from "@/lib/tipos";
import { accionSesionDeHoy, evaluacionDeSesion } from "./reglas";

describe("accionSesionDeHoy", () => {
  it("continúa la sesión en curso, sea del tipo que sea", () => {
    expect(accionSesionDeHoy({ evaluacionPendiente: true }, { id: "s1", tipo: "conversacion" })).toMatchObject({
      tipo: "continuar",
      sesionId: "s1",
      etiqueta: "Continuar la sesión",
    });
    expect(accionSesionDeHoy({ evaluacionPendiente: true }, { id: "s2", tipo: "evaluacion" })).toMatchObject({
      tipo: "continuar",
      sesionId: "s2",
      etiqueta: "Continuar la evaluación",
    });
  });

  it("con la evaluación pendiente y nada en curso, abre la evaluación", () => {
    expect(accionSesionDeHoy({ evaluacionPendiente: true }, null)).toMatchObject({
      tipo: "abrir",
      tipoSesion: "evaluacion",
    });
  });

  it("si no, abre una conversación", () => {
    expect(accionSesionDeHoy({ evaluacionPendiente: false }, null)).toMatchObject({
      tipo: "abrir",
      tipoSesion: "conversacion",
      etiqueta: "Sesión de hoy",
    });
  });
});

const evaluacion = (id: string, creadaEn: string): Evaluacion => ({
  id,
  tipo: "inicial",
  niveles: {
    comprension_oral: null,
    expresion_oral: null,
    lectura: "B2",
    escritura: "B1",
    gramatica: "B1",
    vocabulario: "B2",
  },
  justificacion: "",
  creadaEn,
});

describe("evaluacionDeSesion", () => {
  const sesion = { iniciadaEn: "2026-12-02T10:00:00Z", finalizadaEn: "2026-12-02T10:20:00Z" };

  it("elige la creada al terminar la sesión", () => {
    const lista = [
      evaluacion("antigua", "2026-11-01T10:21:00Z"),
      evaluacion("esta", "2026-12-02T10:20:30Z"),
      evaluacion("posterior", "2026-12-09T10:00:00Z"),
    ];
    expect(evaluacionDeSesion(sesion, lista)?.id).toBe("esta");
  });

  it("null si ninguna encaja", () => {
    expect(evaluacionDeSesion(sesion, [evaluacion("antigua", "2026-11-01T10:21:00Z")])).toBeNull();
    expect(evaluacionDeSesion(sesion, [])).toBeNull();
  });
});
