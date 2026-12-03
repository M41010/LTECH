/**
 * Esquemas zod de las salidas estructuradas de la IA (`docs/API.md`): el análisis de una conversación y el
 * resultado de una evaluación. Se pasan al proveedor como JSON Schema (`esquemaJson`) para que el modelo
 * responda con esa forma, y su respuesta se valida siempre con zod, venga de donde venga.
 */
import { GRAVEDADES_ERROR, NIVELES_MCER, type Analisis, type Niveles } from "@nucleo/tipos";
import { z } from "zod";

const texto = (max: number) => z.string().trim().min(1).max(max);

export const esquemaErrorDetectado = z.object({
  clavePatron: texto(120),
  categoria: texto(60),
  dicho: texto(1000),
  correccion: texto(1000),
  explicacion: texto(1000),
  gravedad: z.enum(GRAVEDADES_ERROR),
  nuevo: z.boolean(),
});

export const esquemaExpresionNueva = z.object({
  expresion: texto(200),
  traduccion: texto(300),
  ejemplo: texto(500),
});

/**
 * Lo que devuelve el modelo al analizar una conversación. `erroresSuperados` no lo decide el modelo: lo
 * calcula `registrarErrores` y se añade después para formar el `Analisis` del contrato.
 */
export const esquemaSalidaAnalisis = z.object({
  resumen: texto(2000),
  tareaManana: texto(1000),
  puntosFuertes: z.array(texto(500)).max(5),
  errores: z.array(esquemaErrorDetectado).max(30),
  expresionesNuevas: z.array(esquemaExpresionNueva).max(8),
  /** Notas prudentes sobre las palabras dudosas de la voz (`analisis/v3`, ADR 0013); vacía si no hubo voz. */
  pronunciacion: z.array(texto(500)).max(5),
});
export type SalidaAnalisis = z.infer<typeof esquemaSalidaAnalisis>;

/** El `Analisis` completo tal como se guarda (cifrado) y se devuelve. */
export const esquemaAnalisis = esquemaSalidaAnalisis.extend({
  erroresSuperados: z.array(z.string()),
  // Los análisis guardados antes de analisis/v3 no la tienen.
  pronunciacion: z.array(z.string()).optional(),
});

/**
 * Lo que devuelve el modelo al analizar una lección: lo mismo que en una conversación y si el alumno ha demostrado
 * los objetivos de la unidad (de eso depende que la unidad pase a `completada`).
 */
export const esquemaSalidaAnalisisLeccion = esquemaSalidaAnalisis.extend({
  objetivosCumplidos: z.boolean(),
  porQue: texto(1500),
});
export type SalidaAnalisisLeccion = z.infer<typeof esquemaSalidaAnalisisLeccion>;

/**
 * Lo que se guarda de una lección junto a su análisis (en el mismo JSON cifrado de `analisis_sesion`): el veredicto
 * y qué unidades eran, por su id (el título se lee del currículo al responder).
 */
export const esquemaLeccionGuardada = z.object({
  unidadId: z.uuid().nullable(),
  objetivosCumplidos: z.boolean(),
  porQue: z.string(),
  unidadSiguienteId: z.uuid().nullable(),
});
export type LeccionGuardada = z.infer<typeof esquemaLeccionGuardada>;

/** La lección del día (`leccion/vN`). La API la convierte en el primer mensaje del tutor (`dominio/leccion.ts`). */
export const esquemaLeccion = z.object({
  titulo: texto(200),
  objetivo: texto(500),
  explicacion: texto(4000),
  ejemplos: z.array(z.object({ texto: texto(500), traduccion: texto(500) })).min(2).max(8),
  ejercicios: z.array(z.object({ enunciado: texto(800), solucion: texto(800) })).min(3).max(12),
  dialogo: z.array(z.object({ quien: texto(60), texto: texto(500) })).max(12),
  conexionErrores: texto(1000),
  propuesta: texto(800),
});
export type Leccion = z.infer<typeof esquemaLeccion>;

const nivel = z.enum(NIVELES_MCER);

/**
 * Resultado de una evaluación (`evaluacion/v2.resultado`): la comprensión oral no se puede medir y va siempre a null; la
 * expresión oral solo si hubo intervenciones por voz (si no, la API la deja en null diga lo que diga el modelo).
 */
export const esquemaResultadoEvaluacion = z.object({
  niveles: z.object({
    comprension_oral: z.null(),
    expresion_oral: nivel.nullable(),
    lectura: nivel,
    escritura: nivel,
    gramatica: nivel,
    vocabulario: nivel,
  }),
  justificacion: texto(4000),
});
export type ResultadoEvaluacion = z.infer<typeof esquemaResultadoEvaluacion>;

/**
 * Resultado de una reevaluación (`evaluacion/v3.resultado`, ADR 0015): lo mismo y el comentario de qué ha cambiado
 * respecto a los niveles anteriores, con ejemplos (se guarda cifrado). La comparación por destreza no la decide el
 * modelo: la calcula la API con los niveles.
 */
export const esquemaResultadoReevaluacion = esquemaResultadoEvaluacion.extend({
  comentarioCambios: texto(3000),
});

// Comprobación en tiempo de compilación: los esquemas dan los tipos del contrato (núcleo).
type Igual<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const _analisisCoincide: Igual<z.infer<typeof esquemaAnalisis>, Analisis> = true;
const _nivelesEncajan: ResultadoEvaluacion["niveles"] extends Niveles ? true : false = true;
void _analisisCoincide;
void _nivelesEncajan;

/**
 * Palabras clave de JSON Schema que la salida estructurada de Anthropic no admite (documentación, «JSON Schema
 * limitations»: un 400 si se envían). Se validan con zod. `pattern` sí se admite con expresiones simples, pero las
 * de zod (uuid, email…) no lo son.
 */
const NO_ADMITIDAS = new Set(["minLength", "maxLength", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "maxItems", "pattern", "uniqueItems"]);
/** Tampoco se admiten y no hay forma de expresarlos: si aparecen, el esquema zod está mal pensado para un modelo. */
const PROHIBIDAS = ["oneOf", "not", "if", "then", "else", "patternProperties", "propertyNames", "dependentSchemas"];

function limpiar(nodo: unknown): unknown {
  if (Array.isArray(nodo)) return nodo.map(limpiar);
  if (!nodo || typeof nodo !== "object") return nodo;
  const limpio: Record<string, unknown> = {};
  const quitadas: string[] = [];
  for (const [clave, valor] of Object.entries(nodo)) {
    if (clave === "$schema") continue;
    if (PROHIBIDAS.includes(clave)) throw new Error(`esquemaJson: «${clave}» no se admite en la salida estructurada`);
    // minItems solo se admite con 0 o 1.
    if (NO_ADMITIDAS.has(clave) || (clave === "minItems" && typeof valor === "number" && valor > 1)) {
      quitadas.push(`${clave}: ${JSON.stringify(valor)}`);
      continue;
    }
    // Dentro de `properties` y `$defs` las claves son nombres de campos, no palabras clave.
    limpio[clave] =
      (clave === "properties" || clave === "$defs" || clave === "definitions") && valor && typeof valor === "object"
        ? Object.fromEntries(Object.entries(valor as Record<string, unknown>).map(([nombre, sub]) => [nombre, limpiar(sub)]))
        : limpiar(valor);
  }
  // Lo quitado se cuenta en la descripción, como hacen los ayudantes del SDK: el modelo lo ve aunque no lo imponga
  // la gramática (p. ej. que una lección tenga al menos 3 ejercicios).
  if (quitadas.length > 0) {
    const previa = typeof limpio.description === "string" ? `${limpio.description}\n\n` : "";
    limpio.description = `${previa}{${quitadas.join(", ")}}`;
  }
  // Todo objeto debe cerrar sus propiedades.
  if (limpio.type === "object") limpio.additionalProperties = false;
  return limpio;
}

/**
 * JSON Schema de un esquema zod, listo para `output_config.format` (Anthropic) o `format` (Ollama): sin las
 * restricciones que no se admiten (longitudes, máximos…, anotadas en `description`) y con
 * `additionalProperties: false` en cada objeto. Lo quitado se sigue comprobando al validar con zod.
 */
export function esquemaJson(esquema: z.ZodType): Record<string, unknown> {
  return limpiar(z.toJSONSchema(esquema, { target: "draft-7" })) as Record<string, unknown>;
}
