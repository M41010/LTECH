/**
 * Proveedor de IA con la API de Claude (SDK oficial `@anthropic-ai/sdk`). ADR 0001.
 *
 * - Modelo de `IA_MODELO` (por defecto `claude-opus-5-5`). El razonamiento lo decide el modelo (adaptativo);
 *   se controla con `output_config.effort`: `low` en la conversación, `high` en el análisis y la evaluación.
 * - Conversación en streaming. Salida estructurada con `output_config.format` (JSON Schema) y, además,
 *   validación con zod.
 * - Caché de prompts: el *system prompt* de la sesión no cambia entre turnos y lleva `cache_control`; en la
 *   conversación, además, la caché automática cubre el historial, que solo crece.
 * - *Fallbacks* del servidor (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`): si el modelo
 *   rechaza la petición, la API la repite en el modelo que recomienda para esa categoría dentro de la misma
 *   llamada. Si aun así acaba en `stop_reason: "refusal"`, `ia_rechazo`.
 * - `max_tokens` alcanzado → `ia_respuesta_invalida`. Errores del SDK (429, 5xx, conexión…) →
 *   `ia_no_disponible`. Nunca se registra el contenido de los mensajes ni la clave.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { BetaMessage, BetaMessageParam, BetaUsage } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { ErrorApi } from "../errores.js";
import { registrarFalloIA } from "../registro.js";
import { esquemaJson } from "./esquemas.js";
import {
  errorIA,
  IAAbortada,
  MENSAJES_IA,
  type MensajeIA,
  type PeticionConversacion,
  type PeticionEstructurada,
  type ProveedorIA,
  type ResultadoConversacion,
  type ResultadoEstructurado,
  type Tokens,
  validarSalida,
} from "./proveedor.js";

export const BETA_FALLBACK = "server-side-fallback-2026-07-01";
/** Un turno de chat es corto, pero el razonamiento también cuenta: margen amplio para no cortarlo. */
const MAX_TOKENS_CONVERSACION = 16_000;
/** El análisis y la evaluación razonan a fondo (esfuerzo alto) antes de escribir el JSON. */
const MAX_TOKENS_ESTRUCTURADO = 32_000;

export type OpcionesAnthropic = { claveApi: string; modelo: string; cliente?: Anthropic };

const aMensajesApi = (mensajes: readonly MensajeIA[]): BetaMessageParam[] =>
  mensajes.map((m) => ({ role: m.rol === "usuario" ? "user" : "assistant", content: m.contenido }));

const tokensDe = (uso: BetaUsage): Tokens => ({
  entrada: uso.input_tokens + (uso.cache_creation_input_tokens ?? 0) + (uso.cache_read_input_tokens ?? 0),
  salida: uso.output_tokens,
});

/** `stop_reason` que no son una respuesta completa. Se comprueba antes de leer el contenido. */
function comprobarFin(mensaje: BetaMessage): void {
  if (mensaje.stop_reason === "refusal") {
    registrarFalloIA({ proveedor: "anthropic", motivo: "rechazo", categoria: mensaje.stop_details?.category ?? undefined });
    throw errorIA("ia_rechazo", MENSAJES_IA.rechazo);
  }
  if (mensaje.stop_reason === "max_tokens" || mensaje.stop_reason === "model_context_window_exceeded") {
    registrarFalloIA({ proveedor: "anthropic", motivo: mensaje.stop_reason });
    throw errorIA("ia_respuesta_invalida", MENSAJES_IA.truncada);
  }
}

/**
 * Traduce cualquier error de una llamada a los errores de la API (ver `proveedor.ts`). Usa las clases tipadas
 * del SDK, de la más concreta a la más general. Solo se registra el estado y el tipo, nunca el mensaje.
 */
export function traducirErrorAnthropic(error: unknown, señal?: AbortSignal): Error {
  if (error instanceof ErrorApi || error instanceof IAAbortada) return error;
  if (error instanceof Anthropic.APIUserAbortError || señal?.aborted) return new IAAbortada();
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError || error instanceof Anthropic.NotFoundError) {
    registrarFalloIA({ proveedor: "anthropic", motivo: "credenciales_o_modelo", estado: error.status });
    return errorIA("ia_no_disponible", MENSAJES_IA.credenciales);
  }
  if (error instanceof Anthropic.RateLimitError) {
    registrarFalloIA({ proveedor: "anthropic", motivo: "limite", estado: error.status });
    return errorIA("ia_no_disponible", MENSAJES_IA.limite);
  }
  // APIConnectionError hereda de APIError: va antes.
  if (error instanceof Anthropic.APIConnectionError) {
    registrarFalloIA({ proveedor: "anthropic", motivo: error instanceof Anthropic.APIConnectionTimeoutError ? "tiempo_agotado" : "conexion" });
    return errorIA("ia_no_disponible", MENSAJES_IA.noDisponible);
  }
  if (error instanceof Anthropic.APIError) {
    // 5xx, sobrecarga y errores dentro del stream; también un 400 (sería un fallo nuestro, no del usuario).
    registrarFalloIA({ proveedor: "anthropic", motivo: "api", estado: typeof error.status === "number" ? error.status : undefined, tipo: typeof error.type === "string" ? error.type : undefined });
    return errorIA("ia_no_disponible", MENSAJES_IA.noDisponible);
  }
  return error instanceof Error ? error : new Error(String(error));
}

export function crearProveedorAnthropic({ claveApi, modelo, cliente }: OpcionesAnthropic): ProveedorIA {
  const anthropic = cliente ?? new Anthropic({ apiKey: claveApi });

  return {
    nombre: "anthropic",

    async *conversar({ sistema, mensajes, esfuerzo, señal }: PeticionConversacion): AsyncGenerator<string, ResultadoConversacion, void> {
      const stream = anthropic.beta.messages.stream(
        {
          model: modelo,
          max_tokens: MAX_TOKENS_CONVERSACION,
          betas: [BETA_FALLBACK],
          fallbacks: "default",
          system: [{ type: "text", text: sistema, cache_control: { type: "ephemeral" } }],
          // Caché automática del historial (el último bloque cacheable): cada turno reutiliza el anterior.
          cache_control: { type: "ephemeral" },
          output_config: { effort: esfuerzo },
          messages: aMensajesApi(mensajes),
        },
        { signal: señal },
      );
      let terminado = false;
      try {
        let texto = "";
        for await (const evento of stream) {
          if (evento.type === "content_block_delta" && evento.delta.type === "text_delta") {
            texto += evento.delta.text;
            yield evento.delta.text;
          }
        }
        const final = await stream.finalMessage();
        terminado = true;
        comprobarFin(final);
        // Lo entregado es lo que se guarda: con un fallback a mitad, la continuación va detrás del trozo ya enviado.
        return { texto, modelo: final.model, tokens: tokensDe(final.usage) };
      } catch (error) {
        terminado = true;
        throw traducirErrorAnthropic(error, señal);
      } finally {
        // Si quien consume deja de leer a medias, se corta la petición.
        if (!terminado) stream.abort();
      }
    },

    async generarEstructurado<T>({ sistema, prompt, esquema, esfuerzo, señal }: PeticionEstructurada<T>): Promise<ResultadoEstructurado<T>> {
      try {
        // En streaming aunque no se muestre: con max_tokens alto evita los tiempos de espera de HTTP.
        const final = await anthropic.beta.messages
          .stream(
            {
              model: modelo,
              max_tokens: MAX_TOKENS_ESTRUCTURADO,
              betas: [BETA_FALLBACK],
              fallbacks: "default",
              ...(sistema ? { system: [{ type: "text" as const, text: sistema, cache_control: { type: "ephemeral" as const } }] } : {}),
              output_config: { effort: esfuerzo, format: { type: "json_schema", schema: esquemaJson(esquema) } },
              messages: [{ role: "user", content: prompt }],
            },
            { signal: señal },
          )
          .finalMessage();
        comprobarFin(final);
        const texto = final.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
        const datos = validarSalida(texto, esquema);
        return { datos, modelo: final.model, tokens: tokensDe(final.usage) };
      } catch (error) {
        throw traducirErrorAnthropic(error, señal);
      }
    },
  };
}
