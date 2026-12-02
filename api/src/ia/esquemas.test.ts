import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ErrorApi } from "../errores.js";
import { candidatosEstructurados } from "./falso.js";
import {
  esquemaJson,
  esquemaLeccion,
  esquemaResultadoEvaluacion,
  esquemaSalidaAnalisis,
  esquemaSalidaAnalisisLeccion,
} from "./esquemas.js";
import { validarSalida } from "./proveedor.js";

const [ANALISIS, EVALUACION, LECCION, ANALISIS_LECCION] = candidatosEstructurados("Eres un profesor experto de inglés");

const codigoDe = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (error) {
    return error instanceof ErrorApi ? `${error.estado} ${error.codigo}` : String(error);
  }
  return undefined;
};

describe("esquemas de las salidas estructuradas", () => {
  it("aceptan un análisis y una evaluación válidos", () => {
    assert.ok(esquemaSalidaAnalisis.safeParse(ANALISIS).success);
    assert.ok(esquemaResultadoEvaluacion.safeParse(EVALUACION).success);
    // Y no se confunden entre sí.
    assert.ok(!esquemaSalidaAnalisis.safeParse(EVALUACION).success);
    assert.ok(!esquemaResultadoEvaluacion.safeParse(ANALISIS).success);
  });

  it("la lección y su análisis: el falso da uno válido de cada y no se confunden con los demás", () => {
    assert.ok(esquemaLeccion.safeParse(LECCION).success);
    assert.ok(esquemaSalidaAnalisisLeccion.safeParse(ANALISIS_LECCION).success);
    assert.ok(!esquemaSalidaAnalisisLeccion.safeParse(ANALISIS).success, "un análisis normal no dice si se cumplieron los objetivos");
    for (const otro of [ANALISIS, EVALUACION, ANALISIS_LECCION]) assert.ok(!esquemaLeccion.safeParse(otro).success);
    assert.ok(!esquemaLeccion.safeParse({ ...(LECCION as object), ejercicios: [] }).success, "sin ejercicios no hay lección");
    assert.ok(!esquemaSalidaAnalisisLeccion.safeParse({ ...(ANALISIS_LECCION as object), objetivosCumplidos: "sí" }).success);
    const schema = esquemaJson(esquemaSalidaAnalisisLeccion);
    assert.ok((schema.required as string[]).includes("objetivosCumplidos"));
  });

  it("rechazan datos inválidos", () => {
    const analisis = ANALISIS as { errores: object[] };
    assert.ok(!esquemaSalidaAnalisis.safeParse({ ...analisis, errores: [{ ...analisis.errores[0], gravedad: "grave" }] }).success);
    assert.ok(!esquemaSalidaAnalisis.safeParse({ ...analisis, resumen: "   " }).success, "texto vacío");
    assert.ok(!esquemaSalidaAnalisis.safeParse({ ...analisis, expresionesNuevas: Array(9).fill({ expresion: "a", traduccion: "b", ejemplo: "c" }) }).success);
    const evaluacion = EVALUACION as { niveles: object };
    assert.ok(!esquemaResultadoEvaluacion.safeParse({ ...evaluacion, niveles: { ...evaluacion.niveles, lectura: "D1" } }).success);
    assert.ok(!esquemaResultadoEvaluacion.safeParse({ ...evaluacion, niveles: { ...evaluacion.niveles, comprension_oral: "B1" } }).success, "la comprensión oral va a null");
    // La expresión oral puede estimarse si hubo voz (evaluacion/v2.resultado); la API la anula si no la hubo.
    assert.ok(esquemaResultadoEvaluacion.safeParse({ ...evaluacion, niveles: { ...evaluacion.niveles, expresion_oral: "B1" } }).success);
    assert.ok(!esquemaSalidaAnalisis.safeParse({ ...analisis, pronunciacion: Array(6).fill("nota") }).success, "como mucho 5 notas de pronunciación");
  });

  it("validarSalida: JSON válido → datos; inválido o truncado → 502 ia_respuesta_invalida", () => {
    const texto = JSON.stringify(EVALUACION);
    assert.deepEqual(validarSalida(texto, esquemaResultadoEvaluacion), EVALUACION);
    assert.equal(codigoDe(() => validarSalida(texto.slice(0, texto.length / 2), esquemaResultadoEvaluacion)), "502 ia_respuesta_invalida");
    assert.equal(codigoDe(() => validarSalida('{"niveles": {}}', esquemaResultadoEvaluacion)), "502 ia_respuesta_invalida");
    assert.equal(codigoDe(() => validarSalida("", esquemaSalidaAnalisis)), "502 ia_respuesta_invalida");
  });

  it("el JSON Schema no lleva restricciones no admitidas y cierra todos los objetos", () => {
    const schema = esquemaJson(esquemaSalidaAnalisis);
    const texto = JSON.stringify(schema);
    for (const clave of ["minLength", "maxLength", "maxItems", "$schema", "pattern"]) assert.ok(!texto.includes(`"${clave}"`), clave);
    const objetos: Record<string, unknown>[] = [];
    const recorrer = (nodo: unknown): void => {
      if (Array.isArray(nodo)) nodo.forEach(recorrer);
      else if (nodo && typeof nodo === "object") {
        const o = nodo as Record<string, unknown>;
        if (o.type === "object") objetos.push(o);
        Object.values(o).forEach(recorrer);
      }
    };
    recorrer(schema);
    assert.ok(objetos.length >= 3);
    for (const o of objetos) assert.equal(o.additionalProperties, false);
    assert.deepEqual((schema.required as string[]).sort(), ["errores", "expresionesNuevas", "pronunciacion", "puntosFuertes", "resumen", "tareaManana"]);
  });
});
