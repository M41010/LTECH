import type { Perfil } from "@nucleo/tipos";
import { describe, expect, it } from "vitest";
import { accionSesionDeHoy, nombreIdioma, otraSesionDeHoy, saludo, textoPendientes, textoRacha } from "./inicio";

const UNIDAD = { id: "u1", clave: "a1-01", nivel: "A1" as const, titulo: "Saludos" };
type PerfilHoy = Pick<Perfil, "evaluacionPendiente" | "sesionRecomendada" | "unidadActual">;
const perfil = (cambios: Partial<PerfilHoy> = {}): PerfilHoy => ({
  evaluacionPendiente: false,
  sesionRecomendada: { tipo: "conversacion", unidad: null },
  unidadActual: { ...UNIDAD, estado: "en_curso" },
  ...cambios,
});

describe("pantalla de inicio", () => {
  it("«Sesión de hoy» sigue a sesionRecomendada; con una en curso, continuarla", () => {
    expect(accionSesionDeHoy(perfil({ evaluacionPendiente: true, sesionRecomendada: { tipo: "evaluacion", unidad: null } }), null)).toMatchObject({
      tipo: "abrir",
      tipoSesion: "evaluacion",
      etiqueta: "Hacer la evaluación",
    });
    expect(accionSesionDeHoy(perfil({ sesionRecomendada: { tipo: "leccion", unidad: UNIDAD } }), null)).toMatchObject({
      tipoSesion: "leccion",
      etiqueta: "Lección: Saludos",
    });
    expect(accionSesionDeHoy(perfil(), { id: "s1", tipo: "leccion" })).toMatchObject({ tipo: "continuar", sesionId: "s1", etiqueta: "Continuar la lección" });
  });

  it("la otra opción: conversación ↔ lección; nada con la evaluación pendiente o una sesión en curso", () => {
    expect(otraSesionDeHoy(perfil({ sesionRecomendada: { tipo: "leccion", unidad: UNIDAD } }), null)?.tipoSesion).toBe("conversacion");
    expect(otraSesionDeHoy(perfil(), null)?.tipoSesion).toBe("leccion");
    expect(otraSesionDeHoy(perfil({ unidadActual: null }), null)).toBeNull();
    expect(otraSesionDeHoy(perfil({ evaluacionPendiente: true }), null)).toBeNull();
    expect(otraSesionDeHoy(perfil(), { id: "s" })).toBeNull();
  });

  it("textos de racha, pendientes, idioma y saludo", () => {
    expect(textoRacha({ actual: 0, maxima: 3, hoy: false, ultimoDia: null })).toBe("Sin racha");
    expect(textoRacha({ actual: 1, maxima: 3, hoy: true, ultimoDia: "2026-12-02" })).toBe("Racha: 1 día");
    expect(textoRacha({ actual: 4, maxima: 4, hoy: false, ultimoDia: "2026-12-01" })).toBe("Racha: 4 días (haz hoy tu sesión)");
    expect(textoPendientes(0)).toBe("Nada que repasar hoy");
    expect(textoPendientes(1)).toBe("1 tarjeta por repasar");
    expect(nombreIdioma("it", [{ codigo: "it", nombre: "Italiano" }])).toBe("Italiano");
    expect(nombreIdioma("de", undefined)).toBe("DE");
    expect([saludo(8), saludo(15), saludo(23)]).toEqual(["Buenos días", "Buenas tardes", "Buenas noches"]);
  });
});
