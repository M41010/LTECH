/**
 * Voz (lógica pura, ADR 0013): de la respuesta del servicio a lo que ve la web, las palabras dudosas que se guardan
 * con un mensaje y lo que se cuenta a la IA de los turnos dictados.
 *
 * Whisper «corrige» lo que oye hacia frases bien formadas, así que una confianza baja es una pista (puede que la
 * palabra no se pronunciara con claridad, o que haya ruido), nunca la prueba de un error de pronunciación.
 */
import type { PalabraDudosa, Transcripcion } from "@nucleo/tipos";
import { z } from "zod";
import type { RespuestaTranscribir } from "../voz/servicio.js";

/** Por debajo de esta confianza (0–1), una palabra se marca como dudosa. */
export const UMBRAL_DUDOSA = 0.6;
/** Palabras dudosas como mucho por mensaje. */
export const MAX_PALABRAS_DUDOSAS = 30;
/** Longitud máxima de una palabra dudosa. */
export const MAX_LONGITUD_PALABRA = 60;

/** Las palabras dudosas tal como llegan con un mensaje y como se guardan (cifradas). */
export const esquemaPalabrasDudosas = z
  .array(
    z.object({
      palabra: z.string().trim().min(1).max(MAX_LONGITUD_PALABRA),
      confianza: z.number().min(0).max(1),
    }),
  )
  .max(MAX_PALABRAS_DUDOSAS);

const redondear = (n: number) => Math.round(n * 100) / 100;

/** Letras, marcas, números y apóstrofos o guiones internos: «don't», «aujourd'hui», «e-mail». */
const PALABRA = /[\p{L}\p{M}\p{N}]+(?:['’-][\p{L}\p{M}\p{N}]+)*/gu;

/** La palabra sin espacios ni puntuación alrededor (Whisper las da con el espacio delante y la coma detrás). */
export function limpiarPalabra(texto: string): string {
  return texto.trim().replace(/^[^\p{L}\p{M}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu, "");
}

const clave = (palabra: string) => palabra.toLocaleLowerCase().replace(/’/g, "'");

/** Las palabras de un texto, en minúsculas y con el apóstrofo normalizado. */
export function palabrasDe(texto: string): Set<string> {
  return new Set([...texto.matchAll(PALABRA)].map((m) => clave(m[0])));
}

/**
 * Lo que devuelve la API al transcribir: el texto, la confianza media de las palabras y las dudosas (por debajo de
 * `UMBRAL_DUDOSA`), sin repetir (se queda la confianza más baja) y en el orden en que se dijeron.
 */
export function resumirTranscripcion(respuesta: RespuestaTranscribir, umbral = UMBRAL_DUDOSA): Transcripcion {
  const palabras = respuesta.segmentos.flatMap((s) => s.palabras);
  const confianzaMedia = palabras.length ? redondear(palabras.reduce((suma, p) => suma + p.confianza, 0) / palabras.length) : 0;
  const dudosas = new Map<string, PalabraDudosa>();
  for (const p of palabras) {
    const palabra = limpiarPalabra(p.texto);
    if (!palabra || palabra.length > MAX_LONGITUD_PALABRA || p.confianza >= umbral) continue;
    const anterior = dudosas.get(clave(palabra));
    if (!anterior) dudosas.set(clave(palabra), { palabra, confianza: redondear(p.confianza) });
    else if (p.confianza < anterior.confianza) anterior.confianza = redondear(p.confianza);
  }
  return {
    texto: respuesta.texto.trim().replace(/\s+/g, " "),
    confianzaMedia,
    palabrasDudosas: [...dudosas.values()].slice(0, MAX_PALABRAS_DUDOSAS),
  };
}

/**
 * Las palabras dudosas que siguen en el mensaje que se envía: el alumno puede haber corregido la transcripción, y
 * una palabra que ya no está no dice nada. También descarta repetidas y las que pasen de la longitud máxima.
 */
export function dudosasDelMensaje(contenido: string, dudosas: readonly PalabraDudosa[]): PalabraDudosa[] {
  const presentes = palabrasDe(contenido);
  const vistas = new Set<string>();
  const resultado: PalabraDudosa[] = [];
  for (const d of dudosas) {
    const palabra = limpiarPalabra(d.palabra);
    const k = clave(palabra);
    if (!palabra || palabra.length > MAX_LONGITUD_PALABRA || vistas.has(k) || !presentes.has(k)) continue;
    vistas.add(k);
    resultado.push({ palabra, confianza: redondear(d.confianza) });
  }
  return resultado.slice(0, MAX_PALABRAS_DUDOSAS);
}

/** Un turno del alumno tal como lo necesitan los prompts de análisis y evaluación. */
export type TurnoConVoz = { rol: "usuario" | "tutor"; origen?: "texto" | "voz"; palabrasDudosas?: readonly PalabraDudosa[] };

/** Cuántas intervenciones del alumno hay y cuántas fueron por voz. */
export function contarTurnosVoz(mensajes: readonly TurnoConVoz[]): { alumno: number; voz: number } {
  const alumno = mensajes.filter((m) => m.rol === "usuario");
  return { alumno: alumno.length, voz: alumno.filter((m) => m.origen === "voz").length };
}

const porcentaje = (confianza: number) => `${Math.round(confianza * 100)} %`;

/**
 * El bloque de pronunciación dudosa de los prompts: una línea por intervención por voz con palabras dudosas,
 * numeradas como en la transcripción («n.º 2»). Las palabras son del alumno: van con las etiquetas de datos
 * desactivadas por quien llama.
 */
export function lineasPronunciacion(mensajes: readonly TurnoConVoz[]): string[] {
  const lineas: string[] = [];
  let n = 0;
  for (const m of mensajes) {
    if (m.rol !== "usuario" || m.origen !== "voz") continue;
    n++;
    const dudosas = m.palabrasDudosas ?? [];
    if (dudosas.length === 0) continue;
    lineas.push(`- Intervención por voz n.º ${n}: ${dudosas.map((d) => `«${d.palabra}» (${porcentaje(d.confianza)})`).join(", ")}`);
  }
  return lineas;
}
