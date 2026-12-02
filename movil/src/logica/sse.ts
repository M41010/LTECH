/**
 * Respuesta del tutor en streaming (SSE) de `POST /api/sesiones/:id/mensajes` (`docs/API.md`), para React Native.
 *
 * `EventSource` solo hace GET y React Native no lo trae, así que se lee el cuerpo de la respuesta:
 * - **Con streaming** (lo normal): `expo/fetch` da `response.body` como `ReadableStream`, y cada trozo pasa por
 *   `LectorSse` según llega. El texto del tutor aparece mientras escribe.
 * - **Sin streaming** (alternativa): si la respuesta no trae `body` (un `fetch` sin streaming, como el de React Native
 *   con `EXPO_PUBLIC_USE_RN_FETCH=1`), se espera al final con `text()` y se procesa todo de una vez. Funciona igual;
 *   solo que la respuesta aparece entera al terminar.
 *
 * El analizador (`LectorSse`) es incremental y puro: recibe texto y devuelve los eventos completos. Sigue el formato
 * de la especificación HTML: fines de línea `\n`, `\r\n` o `\r`; comentarios (`:`, como el `: latido` de la API)
 * ignorados; `id` y `retry` ignorados (no hay reconexión).
 */
import type { EventoError, EventoTutor, Mensaje } from "@nucleo/tipos";
import type { RespuestaHttp } from "./api";

/** Un evento tal como llega: nombre (`message` si no trae `event:`) y datos (las líneas `data:` unidas). */
export interface EventoSse {
  evento: string;
  datos: string;
}

export const CODIGOS_SSE = {
  conexionCortada: "conexion_cortada",
  respuestaInvalida: "respuesta_invalida",
} as const;

export const MENSAJE_CONEXION_CORTADA =
  "Se ha cortado la conexión mientras el tutor respondía. Tu mensaje se ha guardado: vuelve a enviarlo para que conteste.";
export const MENSAJE_RESPUESTA_INVALIDA = "La respuesta del tutor ha llegado incompleta o dañada. Vuelve a enviar tu mensaje.";

/** Analizador incremental de `text/event-stream`. */
export class LectorSse {
  private pendiente = "";
  private nombre = "";
  private datos: string[] = [];
  private primerTrozo = true;

  /** Añade texto recibido y devuelve los eventos que ya están completos (acabados en una línea en blanco). */
  empujar(texto: string): EventoSse[] {
    return this.procesar(texto, false);
  }

  /**
   * El flujo ha terminado: procesa lo que quede. Un evento sin línea en blanco final se entrega igual si tiene
   * datos, por si el servidor cierra justo después de escribirlo.
   */
  terminar(): EventoSse[] {
    const eventos = this.procesar("", true);
    if (this.pendiente !== "") eventos.push(...this.linea(this.pendiente));
    this.pendiente = "";
    eventos.push(...this.linea(""));
    return eventos;
  }

  private procesar(texto: string, final: boolean): EventoSse[] {
    this.pendiente += texto;
    if (this.primerTrozo && this.pendiente.length > 0) {
      if (this.pendiente.charCodeAt(0) === 0xfeff) this.pendiente = this.pendiente.slice(1);
      this.primerTrozo = false;
    }
    const eventos: EventoSse[] = [];
    const patron = /\r\n|\r|\n/g;
    let inicio = 0;
    let coincidencia: RegExpExecArray | null;
    while ((coincidencia = patron.exec(this.pendiente)) !== null) {
      // Un \r al final puede ser la mitad de un \r\n: se espera al siguiente trozo (salvo al terminar).
      if (!final && coincidencia[0] === "\r" && coincidencia.index === this.pendiente.length - 1) break;
      eventos.push(...this.linea(this.pendiente.slice(inicio, coincidencia.index)));
      inicio = coincidencia.index + coincidencia[0].length;
    }
    this.pendiente = this.pendiente.slice(inicio);
    return eventos;
  }

  private linea(linea: string): EventoSse[] {
    if (linea === "") {
      const evento = this.datos.length > 0 ? [{ evento: this.nombre || "message", datos: this.datos.join("\n") }] : [];
      this.nombre = "";
      this.datos = [];
      return evento;
    }
    if (linea.startsWith(":")) return [];
    const dosPuntos = linea.indexOf(":");
    const campo = dosPuntos === -1 ? linea : linea.slice(0, dosPuntos);
    let valor = dosPuntos === -1 ? "" : linea.slice(dosPuntos + 1);
    if (valor.startsWith(" ")) valor = valor.slice(1);
    if (campo === "event") this.nombre = valor;
    else if (campo === "data") this.datos.push(valor);
    return [];
  }
}

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === "object" && valor !== null;
}

function esMensaje(valor: unknown): valor is Mensaje {
  return (
    esObjeto(valor) &&
    typeof valor.id === "string" &&
    typeof valor.orden === "number" &&
    (valor.rol === "usuario" || valor.rol === "tutor") &&
    typeof valor.contenido === "string" &&
    typeof valor.creadoEn === "string"
  );
}

const errorInvalido = (): EventoError => ({ tipo: "error", codigo: CODIGOS_SSE.respuestaInvalida, mensaje: MENSAJE_RESPUESTA_INVALIDA });

/**
 * Convierte un evento SSE en un evento del tutor. `null` si es de un tipo que no se conoce (se ignora, para que la
 * API pueda añadir eventos sin romper la app). Datos ilegibles → evento `error`.
 */
export function interpretarEvento({ evento, datos }: EventoSse): EventoTutor | null {
  if (evento !== "delta" && evento !== "fin" && evento !== "error") return null;
  let json: unknown;
  try {
    json = JSON.parse(datos);
  } catch {
    return errorInvalido();
  }
  if (!esObjeto(json)) return errorInvalido();
  if (evento === "delta") return typeof json.texto === "string" ? { tipo: "delta", texto: json.texto } : errorInvalido();
  if (evento === "fin") {
    return esMensaje(json.mensajeUsuario) && esMensaje(json.mensajeTutor)
      ? { tipo: "fin", mensajeUsuario: json.mensajeUsuario, mensajeTutor: json.mensajeTutor }
      : errorInvalido();
  }
  const codigo = typeof json.codigo === "string" && json.codigo ? json.codigo : "error_interno";
  const mensaje =
    typeof json.mensaje === "string" && json.mensaje.trim() ? json.mensaje : "El tutor no ha podido responder. Vuelve a enviar tu mensaje en un momento.";
  return { tipo: "error", codigo, mensaje };
}

/** Trozos de texto del cuerpo: según llegan si hay `body`; si no, todo de una vez al final (sin streaming). */
async function* trozosDeTexto(respuesta: RespuestaHttp, decodificador: TextDecoder): AsyncGenerator<string> {
  if (!respuesta.body) {
    yield await respuesta.text();
    return;
  }
  const lector = respuesta.body.getReader();
  try {
    while (true) {
      const { done, value } = await lector.read();
      if (done) break;
      yield decodificador.decode(value, { stream: true });
    }
    yield decodificador.decode();
  } finally {
    // Si quien consume deja de leer (tras `fin` o al salir de la pantalla), se libera la conexión.
    await lector.cancel().catch(() => undefined);
  }
}

/**
 * Eventos del tutor a partir de la respuesta. Termina en el primer `fin` o `error`; si el flujo se acaba o se corta
 * antes, entrega un `error` de conexión cortada. Si `senal` se cancela, termina sin más eventos.
 */
export async function* eventosDelTutor(
  respuesta: RespuestaHttp,
  senal?: AbortSignal,
  decodificador: TextDecoder = new TextDecoder("utf-8"),
): AsyncGenerator<EventoTutor> {
  const lector = new LectorSse();
  try {
    for await (const texto of trozosDeTexto(respuesta, decodificador)) {
      for (const crudo of lector.empujar(texto)) {
        const evento = interpretarEvento(crudo);
        if (evento === null) continue;
        yield evento;
        if (evento.tipo !== "delta") return;
      }
    }
    for (const crudo of lector.terminar()) {
      const evento = interpretarEvento(crudo);
      if (evento === null) continue;
      yield evento;
      if (evento.tipo !== "delta") return;
    }
  } catch {
    // Conexión cortada a mitad: se avisa abajo, salvo que la haya cancelado quien la abrió.
  }
  if (senal?.aborted) return;
  yield { tipo: "error", codigo: CODIGOS_SSE.conexionCortada, mensaje: MENSAJE_CONEXION_CORTADA };
}
