/**
 * Proveedor de IA con un modelo local de Ollama (`OLLAMA_URL`, `OLLAMA_MODELO`), por su API REST `/api/chat`.
 * ADR 0001. Comprobado contra docs.ollama.com (`/api/chat`, errores, *thinking* y salidas estructuradas).
 *
 * - Conversación en streaming: Ollama responde NDJSON (un objeto JSON por línea) con `message.content` en
 *   cada trozo y `done: true` en el último, con los contadores de tokens y `done_reason`. El razonamiento de los
 *   modelos que piensan llega aparte, en `message.thinking`, y se ignora.
 * - Salida estructurada: `format` con el JSON Schema del esquema zod, el mismo esquema en el prompt y
 *   `temperature: 0`, como recomienda la documentación; la respuesta se valida igualmente con zod.
 * - Esfuerzo: `low` (la conversación) envía `think: false` para responder rápido; el resto deja el valor por
 *   defecto del modelo. Si el modelo no admite `think` (400 que lo nombra), se repite sin él.
 * - `options.num_ctx` (`OLLAMA_CONTEXTO`): el contexto por defecto de Ollama es corto y, si el prompt no cabe,
 *   Ollama lo recorta sin avisar. `keep_alive` de 30 minutos: entre dos turnos el modelo sigue cargado.
 * - `done_reason: "length"` (límite de tokens) → `ia_respuesta_invalida`. Sin conexión, modelo no descargado
 *   (404), error HTTP o línea `{"error": …}` a mitad del stream → `ia_no_disponible` con un mensaje que dice qué
 *   hacer. Nunca se registra el contenido.
 */
import { z } from "zod";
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
  validarSalida,
} from "./proveedor.js";

/** Contexto por defecto si no se configura: cabe el *system prompt*, 40 mensajes y una transcripción para analizar. */
export const CONTEXTO_OLLAMA_POR_DEFECTO = 16_384;
export const KEEP_ALIVE_OLLAMA = "30m";

export type OpcionesOllama = {
  url: string;
  modelo: string;
  /** `options.num_ctx`, en tokens. */
  contexto?: number;
  /** Para las pruebas: un fetch simulado. */
  fetch?: typeof fetch;
};

type MensajeOllama = { role: "system" | "user" | "assistant"; content: string };

const trozo = z.object({
  model: z.string().optional(),
  message: z.object({ content: z.string().default(""), thinking: z.string().optional() }).optional(),
  done: z.boolean().default(false),
  done_reason: z.string().optional(),
  prompt_eval_count: z.number().optional(),
  eval_count: z.number().optional(),
  error: z.string().optional(),
});
type Trozo = z.infer<typeof trozo>;

const aMensajes = (sistema: string | undefined, mensajes: readonly MensajeIA[]): MensajeOllama[] => [
  ...(sistema ? [{ role: "system" as const, content: sistema }] : []),
  ...mensajes.map((m) => ({ role: m.rol === "usuario" ? ("user" as const) : ("assistant" as const), content: m.contenido })),
];

function leerTrozo(linea: string): Trozo {
  let json: unknown;
  try {
    json = JSON.parse(linea);
  } catch {
    throw errorIA("ia_respuesta_invalida", MENSAJES_IA.invalida);
  }
  const resultado = trozo.safeParse(json);
  if (!resultado.success) throw errorIA("ia_respuesta_invalida", MENSAJES_IA.invalida);
  if (resultado.data.error) {
    // Un error a mitad del stream llega como línea `{"error": …}` con el estado 200 ya enviado.
    registrarFalloIA({ proveedor: "ollama", motivo: "error_en_respuesta" });
    throw errorIA("ia_no_disponible", MENSAJES_IA.noDisponible);
  }
  return resultado.data;
}

/** El 400 que da un modelo sin razonamiento cuando se le pasa `think`. */
class ThinkNoAdmitido extends Error {}

export function crearProveedorOllama({ url, modelo, contexto = CONTEXTO_OLLAMA_POR_DEFECTO, fetch: fetchOllama = fetch }: OpcionesOllama): ProveedorIA {
  const base = url.replace(/\/+$/, "");
  /** Se apaga si el modelo rechaza `think`. */
  let conThink = true;

  const sinConexion = () =>
    errorIA(
      "ia_no_disponible",
      `La API no puede conectar con Ollama en ${base}. Comprueba que está arrancado (docker compose --profile ollama up) o revisa OLLAMA_URL.`,
    );

  function comprobarFin(final: Trozo): void {
    if (final.done_reason === "length") {
      registrarFalloIA({ proveedor: "ollama", motivo: "max_tokens" });
      throw errorIA("ia_respuesta_invalida", MENSAJES_IA.truncada);
    }
    // Ollama recorta el prompt que no cabe en num_ctx sin avisar: al menos que quede en el registro.
    if ((final.prompt_eval_count ?? 0) >= contexto) registrarFalloIA({ proveedor: "ollama", motivo: "contexto_lleno" });
  }

  function traducirError(error: unknown, señal?: AbortSignal): Error {
    if (error instanceof ErrorApi || error instanceof IAAbortada) return error;
    if (señal?.aborted) return new IAAbortada();
    // fetch lanza TypeError si no hay conexión (Ollama apagado, nombre que no resuelve…).
    registrarFalloIA({ proveedor: "ollama", motivo: "conexion" });
    return sinConexion();
  }

  async function pedir(cuerpo: Record<string, unknown>, señal?: AbortSignal): Promise<Response> {
    const respuesta = await fetchOllama(`${base}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: modelo, keep_alive: KEEP_ALIVE_OLLAMA, ...cuerpo, options: { num_ctx: contexto, ...(cuerpo.options as object | undefined) } }),
      signal: señal,
    });
    if (respuesta.ok) return respuesta;
    // Los errores son `{"error": "…"}`; el texto solo se usa para decidir, nunca se registra.
    const detalle = await respuesta.text().catch(() => "");
    if (respuesta.status === 400 && "think" in cuerpo && /think/i.test(detalle)) throw new ThinkNoAdmitido();
    registrarFalloIA({ proveedor: "ollama", motivo: respuesta.status === 404 ? "modelo_no_descargado" : "http", estado: respuesta.status });
    throw errorIA(
      "ia_no_disponible",
      respuesta.status === 404
        ? `El modelo «${modelo}» no está descargado en Ollama. Descárgalo con «ollama pull ${modelo}» o cambia OLLAMA_MODELO.`
        : MENSAJES_IA.noDisponible,
    );
  }

  /** Pide con `think` si se puede; si el modelo no lo admite, lo quita para siempre y repite. */
  async function pedirConThink(cuerpo: Record<string, unknown>, think: boolean | undefined, señal?: AbortSignal): Promise<Response> {
    if (think === undefined || !conThink) return pedir(cuerpo, señal);
    try {
      return await pedir({ ...cuerpo, think }, señal);
    } catch (error) {
      if (!(error instanceof ThinkNoAdmitido)) throw error;
      conThink = false;
      registrarFalloIA({ proveedor: "ollama", motivo: "think_no_admitido", estado: 400 });
      return pedir(cuerpo, señal);
    }
  }

  return {
    nombre: "ollama",

    async *conversar({ sistema, mensajes, esfuerzo, señal }: PeticionConversacion): AsyncGenerator<string, ResultadoConversacion, void> {
      try {
        const respuesta = await pedirConThink({ messages: aMensajes(sistema, mensajes), stream: true }, esfuerzo === "low" ? false : undefined, señal);
        if (!respuesta.body) throw errorIA("ia_no_disponible", MENSAJES_IA.noDisponible);
        let texto = "";
        for await (const linea of lineas(respuesta.body)) {
          const t = leerTrozo(linea);
          const contenido = t.message?.content ?? "";
          if (contenido) {
            texto += contenido;
            yield contenido;
          }
          if (t.done) {
            comprobarFin(t);
            return { texto, modelo: t.model ?? modelo, tokens: { entrada: t.prompt_eval_count ?? 0, salida: t.eval_count ?? 0 } };
          }
        }
        // El cuerpo se cerró sin el trozo final.
        throw errorIA("ia_respuesta_invalida", MENSAJES_IA.invalida);
      } catch (error) {
        throw traducirError(error, señal);
      }
    },

    async generarEstructurado<T>({ sistema, prompt, esquema, esfuerzo, señal }: PeticionEstructurada<T>): Promise<ResultadoEstructurado<T>> {
      try {
        const schema = esquemaJson(esquema);
        // La documentación recomienda poner también el esquema en el prompt para orientar al modelo.
        const conEsquema = `${prompt}\n\nResponde solo con un objeto JSON que siga este JSON Schema:\n${JSON.stringify(schema)}`;
        const respuesta = await pedirConThink(
          {
            messages: aMensajes(sistema, [{ rol: "usuario", contenido: conEsquema }]),
            stream: false,
            format: schema,
            options: { temperature: 0 },
          },
          esfuerzo === "low" ? false : undefined,
          señal,
        );
        const final = leerTrozo(await respuesta.text());
        comprobarFin(final);
        const datos = validarSalida(final.message?.content ?? "", esquema);
        return { datos, modelo: final.model ?? modelo, tokens: { entrada: final.prompt_eval_count ?? 0, salida: final.eval_count ?? 0 } };
      } catch (error) {
        throw traducirError(error, señal);
      }
    },
  };
}

/** Lee un cuerpo NDJSON línea a línea. */
async function* lineas(cuerpo: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decodificador = new TextDecoder();
  let pendiente = "";
  for await (const bytes of cuerpo) {
    pendiente += decodificador.decode(bytes, { stream: true });
    let salto: number;
    while ((salto = pendiente.indexOf("\n")) !== -1) {
      const linea = pendiente.slice(0, salto).trim();
      pendiente = pendiente.slice(salto + 1);
      if (linea) yield linea;
    }
  }
  pendiente += decodificador.decode();
  if (pendiente.trim()) yield pendiente.trim();
}
