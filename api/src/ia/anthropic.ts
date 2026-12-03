/**
 * Proveedor de IA con la API de Claude (SDK oficial `@anthropic-ai/sdk`). ADR 0001.
 *
 * Cada punto está comprobado contra la documentación oficial (platform.claude.com/docs) y los tipos del SDK
 * instalado; `proveedores-contrato.test.ts` fija la petición exacta y la lectura de respuestas grabadas.
 *
 * - Modelo de `IA_MODELO` (por defecto `claude-opus-5-5`). En Opus 5.5 el razonamiento va siempre activado
 *   (adaptativo): no se envía `thinking` (`disabled` o `budget_tokens` darían 400) y se controla con
 *   `output_config.effort`: `low` en la conversación, `high` en el análisis y la evaluación. Siempre explícito: en
 *   Opus 5.5 el valor por defecto es `medium`.
 * - Siempre en streaming (`beta.messages.stream` + `finalMessage()`): con `max_tokens` altos evita los tiempos de
 *   espera de HTTP. El razonamiento cuenta en `max_tokens`; sus bloques `thinking` (vacíos por defecto) se ignoran.
 * - Salida estructurada con `output_config.format` (`json_schema`, ver `esquemaJson`) y, además, validación con zod.
 * - Caché de prompts: el *system prompt* de la sesión lleva `cache_control` y la caché automática (`cache_control`
 *   en la raíz) cubre el historial, que solo crece: 2 de los 4 puntos de caché. Por debajo de 512 tokens (mínimo de
 *   Opus 5.5) no se cachea, sin error.
 * - *Fallbacks* del servidor (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`): si un clasificador
 *   rechaza la petición, la API la repite en el modelo que recomienda para esa categoría en la misma llamada. En
 *   streaming, un rechazo a mitad conserva lo ya enviado y el otro modelo continúa desde ahí, así que el texto
 *   completo es la concatenación de todos los `text_delta`. Si la cuenta o el modelo no admiten la beta (400 que
 *   la nombra), se repite una vez sin ella y no se vuelve a pedir en este proceso.
 * - `stop_reason: "refusal"` → `ia_rechazo`; `max_tokens` o ventana de contexto → `ia_respuesta_invalida`.
 * - Errores: el SDK ya reintenta 2 veces 408/409/429/5xx/529 y errores de conexión (no los que llegan dentro del
 *   stream). Después: 401/403/404 → credenciales o modelo; 402, límite de gasto o sin saldo → facturación; 429 →
 *   límite; resto → no disponible. Nunca se registra el contenido de los mensajes ni la clave.
 * - Tokens: si hubo *fallback*, `usage.iterations` lleva cada intento (todos se facturan); se suman. Si no,
 *   `usage` de la raíz. La entrada incluye lo leído y lo escrito en caché.
 */
import Anthropic from "@anthropic-ai/sdk";
import type {
  BetaMessage,
  BetaMessageParam,
  BetaUsage,
  MessageCreateParamsBase,
} from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { ErrorApi } from "../errores.js";
import { registrarFalloIA } from "../registro.js";
import { esquemaJson } from "./esquemas.js";
import {
  errorIA,
  IAAbortada,
  MENSAJES_IA,
  type Esfuerzo,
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
export const MAX_TOKENS_CONVERSACION = 16_000;
/** El análisis y la evaluación razonan a fondo (esfuerzo alto) antes de escribir el JSON. */
export const MAX_TOKENS_ESTRUCTURADO = 32_000;

export type OpcionesAnthropic = { claveApi: string; modelo: string; cliente?: Anthropic };

const aMensajesApi = (mensajes: readonly MensajeIA[]): BetaMessageParam[] =>
  mensajes.map((m) => ({ role: m.rol === "usuario" ? "user" : "assistant", content: m.contenido }));

/**
 * Tokens facturados de una respuesta. Con *fallback*, la raíz de `usage` solo cuenta el intento que respondió; cada
 * intento (también el rechazado) está en `usage.iterations` y se factura aparte, así que se suman todos.
 */
export function tokensDe(uso: BetaUsage): Tokens {
  const entrada = (u: { input_tokens: number | null; cache_creation_input_tokens: number | null; cache_read_input_tokens: number | null }) =>
    (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
  const intentos = uso.iterations ?? [];
  if (intentos.length > 0) {
    return {
      entrada: intentos.reduce((suma, i) => suma + entrada(i), 0),
      salida: intentos.reduce((suma, i) => suma + (i.output_tokens ?? 0), 0),
    };
  }
  return { entrada: entrada(uso), salida: uso.output_tokens };
}

/** `stop_reason` que no son una respuesta completa. Se comprueba antes de leer el contenido. */
function comprobarFin(mensaje: BetaMessage): void {
  if (mensaje.stop_reason === "refusal") {
    registrarFalloIA({ proveedor: "anthropic", motivo: "rechazo", categoria: mensaje.stop_details?.category ?? undefined, modelo: mensaje.model });
    throw errorIA("ia_rechazo", MENSAJES_IA.rechazo);
  }
  if (mensaje.stop_reason === "max_tokens" || mensaje.stop_reason === "model_context_window_exceeded") {
    registrarFalloIA({ proveedor: "anthropic", motivo: mensaje.stop_reason, modelo: mensaje.model });
    throw errorIA("ia_respuesta_invalida", MENSAJES_IA.truncada);
  }
  // Un rechazo que otro modelo ha resuelto no es un fallo, pero conviene contarlo (es un 200 que nadie vería).
  const fallback = (mensaje.usage.iterations ?? []).some((i) => i.type === "fallback_message");
  if (fallback) registrarFalloIA({ proveedor: "anthropic", motivo: "respondido_por_fallback", modelo: mensaje.model });
}

/** El 400 dice que no se admite la beta o el parámetro `fallbacks` (cuenta, plataforma o modelo sin ella). */
export function esRechazoDeFallbacks(error: unknown): boolean {
  if (!(error instanceof Anthropic.BadRequestError)) return false;
  return /fallback/i.test(error.apiMessage ?? error.message);
}

/** Sin saldo, límite de gasto o problema de pago: no se arregla reintentando. */
function esFacturacion(error: { status: unknown; type: string | null; errorCode: string | null; apiMessage: string | null }): boolean {
  if (error.status === 402 || error.type === "billing_error") return true;
  if (error.errorCode === "enforced_spend_limit_reached") return true;
  return error.status === 400 && /credit balance|spend limit|billing/i.test(error.apiMessage ?? "");
}

/**
 * Traduce cualquier error de una llamada a los errores de la API (ver `proveedor.ts`). Usa las clases tipadas
 * del SDK, de la más concreta a la más general. Solo se registra el estado, el tipo, el código y el id de la
 * petición, nunca el mensaje.
 */
export function traducirErrorAnthropic(error: unknown, señal?: AbortSignal): Error {
  if (error instanceof ErrorApi || error instanceof IAAbortada) return error;
  if (error instanceof Anthropic.APIUserAbortError || señal?.aborted) return new IAAbortada();
  // APIConnectionError hereda de APIError: va antes.
  if (error instanceof Anthropic.APIConnectionError) {
    registrarFalloIA({ proveedor: "anthropic", motivo: error instanceof Anthropic.APIConnectionTimeoutError ? "tiempo_agotado" : "conexion" });
    return errorIA("ia_no_disponible", MENSAJES_IA.noDisponible);
  }
  if (!(error instanceof Anthropic.APIError)) return error instanceof Error ? error : new Error(String(error));

  const datos = {
    proveedor: "anthropic",
    estado: typeof error.status === "number" ? error.status : undefined,
    tipo: error.type ?? undefined,
    codigo: error.errorCode ?? undefined,
    peticion: error.requestID ?? undefined,
  };
  if (esFacturacion(error)) {
    registrarFalloIA({ ...datos, motivo: "facturacion" });
    return errorIA("ia_no_disponible", MENSAJES_IA.saldo);
  }
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError || error instanceof Anthropic.NotFoundError) {
    registrarFalloIA({ ...datos, motivo: "credenciales_o_modelo" });
    return errorIA("ia_no_disponible", MENSAJES_IA.credenciales);
  }
  if (error instanceof Anthropic.RateLimitError) {
    registrarFalloIA({ ...datos, motivo: "limite" });
    return errorIA("ia_no_disponible", MENSAJES_IA.limite);
  }
  // 529 (o `overloaded_error` dentro del stream), 5xx y un 400 (sería un fallo nuestro, no del usuario: el id de la
  // petición y `node scripts/probar-ia.mjs`, que sí enseña el mensaje, ayudan a encontrarlo).
  const motivo = error instanceof Anthropic.OverloadedError || error.type === "overloaded_error" ? "sobrecarga" : error instanceof Anthropic.BadRequestError ? "peticion_invalida" : "api";
  registrarFalloIA({ ...datos, motivo });
  return errorIA("ia_no_disponible", MENSAJES_IA.noDisponible);
}

/** Texto de una respuesta: todos los bloques `text`, en orden (los `thinking` y `fallback` no cuentan). */
function textoDe(mensaje: BetaMessage): string {
  return mensaje.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
}

/**
 * La salida estructurada. Con un *fallback* a mitad, el otro modelo continúa el texto ya emitido, así que lo normal
 * es leer todo seguido; si eso no fuera JSON válido, se prueba con lo que hay después del último bloque `fallback`.
 */
function datosDe<T>(mensaje: BetaMessage, esquema: PeticionEstructurada<T>["esquema"]): T {
  try {
    return validarSalida(textoDe(mensaje), esquema);
  } catch (error) {
    const ultimo = mensaje.content.findLastIndex((b) => b.type === "fallback");
    if (ultimo === -1) throw error;
    const despues = mensaje.content.slice(ultimo + 1).flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
    return validarSalida(despues, esquema);
  }
}

export function crearProveedorAnthropic({ claveApi, modelo, cliente }: OpcionesAnthropic): ProveedorIA {
  const anthropic = cliente ?? new Anthropic({ apiKey: claveApi });
  /** Se apaga si la API rechaza la beta de *fallbacks*; el resto del proceso va sin ella. */
  let conFallbacks = true;

  /** Lo común a toda petición: modelo, esfuerzo y, si se puede, los *fallbacks* del servidor. */
  const base = (maxTokens: number, esfuerzo: Esfuerzo) =>
    ({
      model: modelo,
      max_tokens: maxTokens,
      output_config: { effort: esfuerzo },
      ...(conFallbacks ? { betas: [BETA_FALLBACK], fallbacks: "default" as const } : {}),
    }) satisfies Partial<MessageCreateParamsBase>;

  /** Ante el 400 de la beta, la apaga y dice si hay que repetir. */
  function sinFallbacksSiHaceFalta(error: unknown): boolean {
    if (!conFallbacks || !esRechazoDeFallbacks(error)) return false;
    conFallbacks = false;
    registrarFalloIA({ proveedor: "anthropic", motivo: "fallbacks_no_admitidos", estado: 400 });
    return true;
  }

  return {
    nombre: "anthropic",

    async *conversar({ sistema, mensajes, esfuerzo, señal }: PeticionConversacion): AsyncGenerator<string, ResultadoConversacion, void> {
      for (;;) {
        const stream = anthropic.beta.messages.stream(
          {
            ...base(MAX_TOKENS_CONVERSACION, esfuerzo),
            system: [{ type: "text", text: sistema, cache_control: { type: "ephemeral" } }],
            // Caché automática del historial (el último bloque cacheable): cada turno reutiliza el anterior.
            cache_control: { type: "ephemeral" },
            messages: aMensajesApi(mensajes),
          },
          { signal: señal },
        );
        let terminado = false;
        let texto = "";
        try {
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
          // El 400 llega antes de cualquier trozo: repetir no duplica nada.
          if (texto === "" && sinFallbacksSiHaceFalta(error)) continue;
          throw traducirErrorAnthropic(error, señal);
        } finally {
          // Si quien consume deja de leer a medias, se corta la petición.
          if (!terminado) stream.abort();
        }
      }
    },

    async generarEstructurado<T>({ sistema, prompt, esquema, esfuerzo, señal }: PeticionEstructurada<T>): Promise<ResultadoEstructurado<T>> {
      for (;;) {
        try {
          const peticion = base(MAX_TOKENS_ESTRUCTURADO, esfuerzo);
          // En streaming aunque no se muestre: con max_tokens alto evita los tiempos de espera de HTTP.
          const final = await anthropic.beta.messages
            .stream(
              {
                ...peticion,
                ...(sistema ? { system: [{ type: "text" as const, text: sistema, cache_control: { type: "ephemeral" as const } }] } : {}),
                output_config: { ...peticion.output_config, format: { type: "json_schema", schema: esquemaJson(esquema) } },
                messages: [{ role: "user", content: prompt }],
              },
              { signal: señal },
            )
            .finalMessage();
          comprobarFin(final);
          return { datos: datosDe(final, esquema), modelo: final.model, tokens: tokensDe(final.usage) };
        } catch (error) {
          if (sinFallbacksSiHaceFalta(error)) continue;
          throw traducirErrorAnthropic(error, señal);
        }
      }
    },
  };
}
