import { describe, expect, it } from "vitest";
import type { Evaluacion, Perfil, UnidadActual } from "@/lib/tipos";
import { accionSesionDeHoy, evaluacionDeSesion, otraSesionDeHoy } from "./reglas";

const SALUDOS: UnidadActual = { id: "u1", clave: "a1-01", nivel: "A1", titulo: "Saludos y presentaciones", estado: "en_curso" };
type PerfilHoy = Pick<Perfil, "evaluacionPendiente" | "sesionRecomendada" | "unidadActual">;
const evaluacionPendiente: PerfilHoy = { evaluacionPendiente: true, sesionRecomendada: { tipo: "evaluacion", unidad: null }, unidadActual: SALUDOS };
const toca = (tipo: "leccion" | "conversacion", unidadActual: UnidadActual | null = SALUDOS): PerfilHoy => ({
  evaluacionPendiente: false,
  sesionRecomendada: { tipo, unidad: tipo === "leccion" ? unidadActual : null },
  unidadActual,
});

describe("accionSesionDeHoy", () => {
  it("continúa la sesión en curso, sea del tipo que sea", () => {
    expect(accionSesionDeHoy(evaluacionPendiente, { id: "s1", tipo: "conversacion" })).toMatchObject({
      tipo: "continuar",
      sesionId: "s1",
      etiqueta: "Continuar la sesión",
    });
    expect(accionSesionDeHoy(evaluacionPendiente, { id: "s2", tipo: "evaluacion" })).toMatchObject({
      tipo: "continuar",
      sesionId: "s2",
      etiqueta: "Continuar la evaluación",
    });
    expect(accionSesionDeHoy(toca("leccion"), { id: "s3", tipo: "leccion" })).toMatchObject({ etiqueta: "Continuar la lección" });
  });

  it("con la evaluación pendiente y nada en curso, abre la evaluación", () => {
    expect(accionSesionDeHoy(evaluacionPendiente, null)).toMatchObject({ tipo: "abrir", tipoSesion: "evaluacion" });
  });

  it("con la reevaluación periódica pendiente, la reevaluación (no la evaluación inicial)", () => {
    const reevaluar = { ...toca("leccion"), reevaluacionPendiente: true, sesionRecomendada: { tipo: "evaluacion" as const, unidad: null } };
    expect(accionSesionDeHoy(reevaluar, null)).toMatchObject({ tipo: "abrir", tipoSesion: "evaluacion", etiqueta: "Empezar la reevaluación" });
    expect(accionSesionDeHoy(reevaluar, { id: "s1", tipo: "evaluacion" })).toMatchObject({ tipo: "continuar" });
    expect(accionSesionDeHoy(evaluacionPendiente, null)).toMatchObject({ etiqueta: "Hacer la evaluación" });
  });

  it("si no, abre la que recomienda la API y dice qué toca", () => {
    expect(accionSesionDeHoy(toca("leccion"), null)).toMatchObject({
      tipo: "abrir",
      tipoSesion: "leccion",
      etiqueta: "Lección: Saludos y presentaciones",
    });
    expect(accionSesionDeHoy(toca("conversacion"), null)).toMatchObject({
      tipo: "abrir",
      tipoSesion: "conversacion",
      etiqueta: "Conversación",
    });
    expect(accionSesionDeHoy(toca("conversacion", null), null).descripcion).toBe("Conversación con el tutor, adaptada a tu nivel y a tus errores.");
  });
});

describe("otraSesionDeHoy", () => {
  it("ofrece el otro tipo: conversación si toca lección, lección de la unidad actual si toca conversación", () => {
    expect(otraSesionDeHoy(toca("leccion"), null)).toMatchObject({ tipoSesion: "conversacion", etiqueta: "Conversación" });
    expect(otraSesionDeHoy(toca("conversacion"), null)).toMatchObject({ tipoSesion: "leccion", etiqueta: "Lección: Saludos y presentaciones" });
  });

  it("con la reevaluación pendiente, ofrece la sesión de siempre como alternativa", () => {
    const reevaluar = (modo: "desde_cero" | "perfeccionamiento", unidad: UnidadActual | null = SALUDOS) => ({
      ...toca("conversacion", unidad),
      modo,
      reevaluacionPendiente: true,
      sesionRecomendada: { tipo: "evaluacion" as const, unidad: null },
    });
    expect(otraSesionDeHoy(reevaluar("desde_cero"), null)).toMatchObject({ tipoSesion: "leccion", etiqueta: "Lección: Saludos y presentaciones" });
    expect(otraSesionDeHoy(reevaluar("perfeccionamiento"), null)).toMatchObject({ tipoSesion: "conversacion" });
    expect(otraSesionDeHoy(reevaluar("desde_cero", { ...SALUDOS, estado: "completada" }), null)).toMatchObject({ tipoSesion: "conversacion" });
    expect(otraSesionDeHoy(reevaluar("desde_cero"), { id: "s1" })).toBeNull();
  });

  it("nada con una sesión en curso, con la evaluación pendiente o sin currículo", () => {
    expect(otraSesionDeHoy(toca("leccion"), { id: "s1" })).toBeNull();
    expect(otraSesionDeHoy(evaluacionPendiente, null)).toBeNull();
    expect(otraSesionDeHoy(toca("conversacion", null), null)).toBeNull();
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
  comparacion: null,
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
