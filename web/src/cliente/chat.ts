/**
 * Estado del chat con el tutor, como reducer puro (se prueba sin navegador).
 *
 * Un turno: la persona envía → su mensaje aparece al momento como «pendiente» → llegan trozos del tutor
 * (`delta`) → `fin` trae los dos mensajes ya guardados y sustituyen a los provisionales. Si algo falla:
 * - con un evento `error` del streaming, el mensaje de la persona **ya se guardó** en la API: se queda en
 *   la conversación marcado como sin respuesta y se puede reenviar;
 * - si la petición no llegó a empezar (sin conexión, 409…), no se guardó: también se puede reenviar, o
 *   recuperarlo en la caja de texto para corregirlo.
 * Lo que el tutor hubiera escrito a medias antes del fallo se descarta: no se ha guardado.
 */
import type { Mensaje, PalabraDudosa } from "@/lib/tipos";

/** Límite del contrato para un mensaje (`POST /api/sesiones/:id/mensajes`). */
export const LONGITUD_MAXIMA_MENSAJE = 4000;
/** A partir de aquí se enseña el contador de caracteres. */
export const AVISO_LONGITUD_MENSAJE = 3500;

/** Un mensaje dictado (ADR 0013): se manda con `origen: "voz"` y las palabras dudosas que siguen en el texto. */
export interface DatosVoz {
  palabrasDudosas: PalabraDudosa[];
}

export type FaseChat = "lista" | "esperando" | "escribiendo" | "fallo";

export interface FalloEnvio {
  /** Mensaje en español para la persona (el de la API o el del evento `error`). */
  mensaje: string;
  codigo: string;
  /** `true` si la API llegó a guardar el mensaje (el fallo fue durante la respuesta del tutor). */
  guardado: boolean;
}

export interface EstadoChat {
  /** Mensajes ya guardados, por orden. */
  mensajes: Mensaje[];
  /** El texto que se está enviando (o que falló), mientras no haya llegado su `Mensaje` guardado. */
  pendiente: string | null;
  /** Si el pendiente se dictó por voz: al reenviarlo, va igual. */
  pendienteVoz: DatosVoz | null;
  /** Lo que lleva escrito el tutor en este turno. */
  respuesta: string;
  fase: FaseChat;
  fallo: FalloEnvio | null;
}

export type AccionChat =
  | { tipo: "cargar"; mensajes: Mensaje[] }
  | { tipo: "enviar"; contenido: string; voz?: DatosVoz | null }
  | { tipo: "delta"; texto: string }
  | { tipo: "fin"; mensajeUsuario: Mensaje; mensajeTutor: Mensaje }
  | { tipo: "fallo"; mensaje: string; codigo: string; guardado: boolean }
  /** La persona recupera el texto no guardado para editarlo: sale de la conversación. */
  | { tipo: "descartar" };

export function estadoInicialChat(mensajes: Mensaje[] = []): EstadoChat {
  return { mensajes: ordenar(mensajes), pendiente: null, pendienteVoz: null, respuesta: "", fase: "lista", fallo: null };
}

function ordenar(mensajes: Mensaje[]): Mensaje[] {
  return [...mensajes].sort((a, b) => a.orden - b.orden);
}

/** Añade sin duplicar (por `id`): si llega dos veces el mismo mensaje, cuenta una. */
function anadir(mensajes: Mensaje[], nuevos: Mensaje[]): Mensaje[] {
  const ids = new Set(mensajes.map((m) => m.id));
  return ordenar([...mensajes, ...nuevos.filter((m) => !ids.has(m.id))]);
}

export function reducirChat(estado: EstadoChat, accion: AccionChat): EstadoChat {
  switch (accion.tipo) {
    case "cargar":
      // Nunca pisa lo que hay (p. ej. a mitad de un turno): solo añade los que falten.
      return { ...estado, mensajes: anadir(estado.mensajes, accion.mensajes) };
    case "enviar": {
      if (estaRespondiendo(estado)) return estado;
      let mensajes = estado.mensajes;
      // Si el anterior falló pero se guardó y ahora se escribe otra cosa, el anterior sigue en la
      // conversación (sin respuesta del tutor), como estará al recargar.
      if (estado.fallo?.guardado && estado.pendiente !== null && estado.pendiente !== accion.contenido) {
        const orden = (mensajes[mensajes.length - 1]?.orden ?? 0) + 1;
        mensajes = [
          ...mensajes,
          {
            id: `sin-respuesta-${orden}`,
            orden,
            rol: "usuario",
            contenido: estado.pendiente,
            creadoEn: "",
            origen: estado.pendienteVoz ? "voz" : "texto",
          },
        ];
      }
      return { mensajes, pendiente: accion.contenido, pendienteVoz: accion.voz ?? null, respuesta: "", fase: "esperando", fallo: null };
    }
    case "delta":
      if (estado.fase !== "esperando" && estado.fase !== "escribiendo") return estado;
      return { ...estado, respuesta: estado.respuesta + accion.texto, fase: "escribiendo" };
    case "fin":
      return {
        mensajes: anadir(estado.mensajes, [accion.mensajeUsuario, accion.mensajeTutor]),
        pendiente: null,
        pendienteVoz: null,
        respuesta: "",
        fase: "lista",
        fallo: null,
      };
    case "fallo":
      return {
        ...estado,
        respuesta: "",
        fase: "fallo",
        fallo: { mensaje: accion.mensaje, codigo: accion.codigo, guardado: accion.guardado },
      };
    case "descartar":
      return { ...estado, pendiente: null, pendienteVoz: null, respuesta: "", fase: "lista", fallo: null };
  }
}

/** Si se puede enviar este texto ahora mismo. */
export function puedeEnviar(estado: EstadoChat, texto: string): boolean {
  const limpio = texto.trim();
  return (
    (estado.fase === "lista" || estado.fase === "fallo") &&
    limpio.length > 0 &&
    texto.length <= LONGITUD_MAXIMA_MENSAJE
  );
}

/** El tutor está respondiendo (esperando el primer trozo o escribiendo). */
export const estaRespondiendo = (estado: EstadoChat) => estado.fase === "esperando" || estado.fase === "escribiendo";
