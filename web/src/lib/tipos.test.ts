import { describe, expect, it } from "vitest";
import {
  CAMBIOS_NIVEL,
  DESTREZAS,
  ESTADOS_ERROR,
  ESTADOS_SESION,
  GRAVEDADES_ERROR,
  MODOS,
  NIVELES_MCER,
  ROLES_MENSAJE,
  TIPOS_EVALUACION,
  TIPOS_SESION,
} from "./tipos";

// Los valores tienen que ser exactamente los de docs/API.md: si cambian allí, cambian aquí.
describe("enumerados del contrato", () => {
  it("coinciden con docs/API.md", () => {
    expect(NIVELES_MCER).toEqual(["A1", "A2", "B1", "B2", "C1", "C2"]);
    expect(DESTREZAS).toEqual(["comprension_oral", "expresion_oral", "lectura", "escritura", "gramatica", "vocabulario"]);
    expect(MODOS).toEqual(["perfeccionamiento", "desde_cero"]);
    expect(TIPOS_SESION).toEqual(["conversacion", "evaluacion", "leccion"]);
    expect(ESTADOS_SESION).toEqual(["en_curso", "finalizada", "analizada", "fallida"]);
    expect(ESTADOS_ERROR).toEqual(["activo", "superado"]);
    expect(ROLES_MENSAJE).toEqual(["usuario", "tutor"]);
    expect(GRAVEDADES_ERROR).toEqual(["menor", "repetido", "cambia_sentido"]);
    expect(TIPOS_EVALUACION).toEqual(["inicial", "reevaluacion"]);
    expect(CAMBIOS_NIVEL).toEqual(["sube", "igual", "baja", "no_evaluada", "sin_datos"]);
  });

  it("no tienen valores repetidos", () => {
    for (const lista of [NIVELES_MCER, DESTREZAS, MODOS, TIPOS_SESION, ESTADOS_SESION, ESTADOS_ERROR]) {
      expect(new Set(lista).size).toBe(lista.length);
    }
  });
});
