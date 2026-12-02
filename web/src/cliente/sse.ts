/**
 * Respuesta del tutor en streaming (SSE) de `POST /api/sesiones/:id/mensajes` (`docs/API.md`).
 *
 * `EventSource` solo hace GET, así que se lee con `fetch` + `ReadableStream`. Uso:
 *
 *   for await (const evento of enviarMensaje(sesionId, texto)) {
 *     if (evento.tipo === "delta") añadir(evento.texto);
 *     else if (evento.tipo === "fin") guardar(evento.mensajeUsuario, evento.mensajeTutor);
 *     else mostrarError(evento.mensaje);
 *   }
 *
 * Si la API rechaza la petición antes de empezar (401, 404, 409 `sesion_cerrada`, 400…) o no hay conexión,
 * lanza `ErrorApi`, igual que el resto del cliente. Una vez empezado, todo acaba en un evento `fin` o
 * `error`: si la conexión se corta o llega algo ilegible, se entrega un `error` con un mensaje en español.
 */
import type { EventoError, EventoTutor, Mensaje, PalabraDudosa } from "@/lib/tipos";
import { abrirPeticion } from "./api";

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
export const MENSAJE_RESPUESTA_INVALIDA =
  "La respuesta del tutor ha llegado incompleta o dañada. Vuelve a enviar tu mensaje.";

/**
 * Lee un flujo `text/event-stream` y entrega cada evento al terminar (línea en blanco). Sigue el formato
 * de la especificación HTML: fines de línea `\n`, `\r\n` o `\r`; comentarios (`:`) ignorados; `id` y
 * `retry` ignorados (no hay reconexión). Un evento sin línea en blanco final se entrega igual si tiene
 * datos, por si el servidor cierra justo después de escribirlo.
 */
export async function* leerEventosSse(cuerpo: ReadableStream<Uint8Array>): AsyncGenerator<EventoSse> {
  const lector = cuerpo.getReader();
  const decodificador = new TextDecoder("utf-8");
  let pendiente = "";
  let nombre = "";
  let datos: string[] = [];
  let primerTrozo = true;

  function* procesarLinea(linea: string): Generator<EventoSse> {
    if (linea === "") {
      if (datos.length > 0) yield { evento: nombre || "message", datos: datos.join("\n") };
      nombre = "";
      datos = [];
      return;
    }
    if (linea.startsWith(":")) return;
    const dosPuntos = linea.indexOf(":");
    const campo = dosPuntos === -1 ? linea : linea.slice(0, dosPuntos);
    let valor = dosPuntos === -1 ? "" : linea.slice(dosPuntos + 1);
    if (valor.startsWith(" ")) valor = valor.slice(1);
    if (campo === "event") nombre = valor;
    else if (campo === "data") datos.push(valor);
  }

  function* procesarTexto(texto: string, final: boolean): Generator<EventoSse> {
    pendiente += texto;
    if (primerTrozo && pendiente.length > 0) {
      if (pendiente.charCodeAt(0) === 0xfeff) pendiente = pendiente.slice(1);
      primerTrozo = false;
    }
    // Un \r al final puede ser la mitad de un \r\n: se espera al siguiente trozo (salvo al terminar).
    const patron = /\r\n|\r|\n/g;
    let inicio = 0;
    let coincidencia: RegExpExecArray | null;
    while ((coincidencia = patron.exec(pendiente)) !== null) {
      if (!final && coincidencia[0] === "\r" && coincidencia.index === pendiente.length - 1) break;
      yield* procesarLinea(pendiente.slice(inicio, coincidencia.index));
      inicio = coincidencia.index + coincidencia[0].length;
    }
    pendiente = pendiente.slice(inicio);
  }

  try {
    while (true) {
      const { done, value } = await lector.read();
      if (done) break;
      yield* procesarTexto(decodificador.decode(value, { stream: true }), false);
    }
    yield* procesarTexto(decodificador.decode(), true);
    if (pendiente !== "") yield* procesarLinea(pendiente);
    pendiente = "";
    yield* procesarLinea("");
  } finally {
    // Si quien consume deja de leer (p. ej. tras `fin`), se libera la conexión.
    await lector.cancel().catch(() => {});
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

const errorInvalido = (): EventoError => ({
  tipo: "error",
  codigo: CODIGOS_SSE.respuestaInvalida,
  mensaje: MENSAJE_RESPUESTA_INVALIDA,
});

/**
 * Convierte un evento SSE en un evento del tutor. `null` si es de un tipo que no se conoce (se ignora,
 * para que la API pueda añadir eventos sin romper la web). Datos ilegibles → evento `error`.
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
  if (evento === "delta") {
    return typeof json.texto === "string" ? { tipo: "delta", texto: json.texto } : errorInvalido();
  }
  if (evento === "fin") {
    return esMensaje(json.mensajeUsuario) && esMensaje(json.mensajeTutor)
      ? { tipo: "fin", mensajeUsuario: json.mensajeUsuario, mensajeTutor: json.mensajeTutor }
      : errorInvalido();
  }
  const codigo = typeof json.codigo === "string" && json.codigo ? json.codigo : "error_interno";
  const mensaje =
    typeof json.mensaje === "string" && json.mensaje.trim()
      ? json.mensaje
      : "El tutor no ha podido responder. Vuelve a enviar tu mensaje en un momento.";
  return { tipo: "error", codigo, mensaje };
}

/**
 * Eventos del tutor a partir del cuerpo de la respuesta. Termina en el primer `fin` o `error`; si el
 * flujo se acaba o se corta antes, entrega un `error` de conexión cortada. Si `senal` se cancela, termina
 * sin más eventos.
 */
export async function* eventosDelTutor(
  cuerpo: ReadableStream<Uint8Array>,
  senal?: AbortSignal,
): AsyncGenerator<EventoTutor> {
  try {
    for await (const crudo of leerEventosSse(cuerpo)) {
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

/**
 * Envía un mensaje del usuario y entrega la respuesta del tutor según llega. Con `voz`, el mensaje va como dictado
 * (`origen: "voz"`) con sus palabras dudosas (ADR 0013).
 */
export async function* enviarMensaje(
  sesionId: string,
  contenido: string,
  senal?: AbortSignal,
  voz?: { palabrasDudosas: PalabraDudosa[] } | null,
): AsyncGenerator<EventoTutor> {
  const respuesta = await abrirPeticion(`/sesiones/${encodeURIComponent(sesionId)}/mensajes`, {
    metodo: "POST",
    cuerpo: voz ? { contenido, origen: "voz", palabrasDudosas: voz.palabrasDudosas } : { contenido },
    senal,
    cabeceras: { Accept: "text/event-stream" },
  });
  if (!respuesta.body) {
    yield { tipo: "error", codigo: CODIGOS_SSE.conexionCortada, mensaje: MENSAJE_CONEXION_CORTADA };
    return;
  }
  yield* eventosDelTutor(respuesta.body, senal);
}
