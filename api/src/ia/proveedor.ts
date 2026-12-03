/**
 * Interfaz común de los proveedores de IA (ADR 0001). Toda llamada a un modelo pasa por aquí: las rutas no
 * saben si responde Claude, un modelo local de Ollama o el proveedor falso de las pruebas.
 *
 * - `conversar()`: un turno del tutor en streaming. Es un generador asíncrono que entrega trozos de texto y,
 *   al terminar, devuelve (`return`) el resultado con el texto completo, el modelo y los tokens.
 * - `generarEstructurado()`: una respuesta JSON que se valida con zod (si no valida, `ia_respuesta_invalida`).
 *
 * Los fallos se lanzan como `ErrorApi` 502 con los códigos de `docs/API.md` (`ia_no_disponible`,
 * `ia_respuesta_invalida`, `ia_rechazo`), así el manejador de errores de la app los responde tal cual. Si la
 * llamada se cancela con la señal, se lanza `IAAbortada`.
 */
import type { z } from "zod";
import { ErrorApi } from "../errores.js";

/** Cuánto razona el modelo: poco en la conversación (rapidez), mucho en el análisis y la evaluación. */
export type Esfuerzo = "low" | "medium" | "high";

export type MensajeIA = { rol: "usuario" | "tutor"; contenido: string };

export type Tokens = { entrada: number; salida: number };

export type ResultadoConversacion = { texto: string; modelo: string; tokens: Tokens };

export type PeticionConversacion = {
  /** System prompt: se arma una vez al empezar la sesión y no cambia entre turnos (caché de prompts). */
  sistema: string;
  /** Historial completo. El primero debe ser del usuario (ver `mensajesParaIA` en `dominio/contexto.ts`). */
  mensajes: MensajeIA[];
  esfuerzo: Esfuerzo;
  /** Cancela la llamada (p. ej. si el navegador se desconecta). */
  señal?: AbortSignal;
};

export type PeticionEstructurada<T> = {
  sistema?: string;
  prompt: string;
  esquema: z.ZodType<T>;
  esfuerzo: Esfuerzo;
  señal?: AbortSignal;
};

export type ResultadoEstructurado<T> = { datos: T; modelo: string; tokens: Tokens };

export interface ProveedorIA {
  /** `anthropic`, `ollama` o `falso`: solo para los registros. */
  readonly nombre: string;
  conversar(peticion: PeticionConversacion): AsyncGenerator<string, ResultadoConversacion, void>;
  generarEstructurado<T>(peticion: PeticionEstructurada<T>): Promise<ResultadoEstructurado<T>>;
}

/** La llamada se canceló con la señal: no hay a quién responder. */
export class IAAbortada extends Error {
  constructor() {
    super("La llamada a la IA se ha cancelado");
    this.name = "IAAbortada";
  }
}

export const MENSAJES_IA = {
  noDisponible: "El tutor no está disponible ahora mismo. Espera un momento y vuelve a intentarlo.",
  limite: "El servicio de IA ha alcanzado su límite de uso. Espera un par de minutos y vuelve a intentarlo.",
  credenciales:
    "La API no puede usar el servicio de IA: la clave o el modelo configurados no son válidos. Revisa ANTHROPIC_API_KEY e IA_MODELO en .env.",
  saldo:
    "El servicio de IA ha rechazado la llamada por la facturación de la cuenta (sin saldo o con el límite de gasto alcanzado). Revisa Plans & Billing en la consola de Anthropic.",
  rechazo:
    "El modelo se ha negado a responder a esto. Reformula el mensaje o cambia de tema y vuelve a intentarlo.",
  truncada: "La respuesta de la IA ha quedado cortada por ser demasiado larga. Vuelve a intentarlo.",
  invalida: "La IA ha devuelto una respuesta con un formato inesperado. Vuelve a intentarlo.",
} as const;

export type CodigoIA = "ia_no_disponible" | "ia_respuesta_invalida" | "ia_rechazo";

export function errorIA(codigo: CodigoIA, mensaje: string): ErrorApi {
  return new ErrorApi(502, codigo, mensaje);
}

/**
 * Interpreta el texto JSON de una salida estructurada y lo valida con zod. Cualquier fallo es
 * `ia_respuesta_invalida`: el esquema que se pide al proveedor no es garantía (Ollama, modelos sin soporte o
 * restricciones que el JSON Schema no expresa, como las longitudes).
 */
export function validarSalida<T>(texto: string, esquema: z.ZodType<T>): T {
  let json: unknown;
  try {
    json = JSON.parse(texto);
  } catch {
    throw errorIA("ia_respuesta_invalida", MENSAJES_IA.invalida);
  }
  const resultado = esquema.safeParse(json);
  if (!resultado.success) throw errorIA("ia_respuesta_invalida", MENSAJES_IA.invalida);
  return resultado.data;
}

/**
 * Consume un turno de `conversar()` entero, avisando de cada trozo, y devuelve el resultado final. Lo usan
 * las rutas para el saludo (sin streaming al cliente) y para el SSE.
 */
export async function consumirConversacion(
  turno: AsyncGenerator<string, ResultadoConversacion, void>,
  alTrozo: (texto: string) => void = () => undefined,
): Promise<ResultadoConversacion> {
  for (;;) {
    const paso = await turno.next();
    if (paso.done) return paso.value;
    alTrozo(paso.value);
  }
}
