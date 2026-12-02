/**
 * Proveedor de IA con un modelo local de Ollama (`OLLAMA_URL`, `OLLAMA_MODELO`), por su API REST `/api/chat`.
 * ADR 0001.
 *
 * - Conversación en streaming: Ollama responde NDJSON (un objeto JSON por línea) con `message.content` en
 *   cada trozo y `done: true` en el último, con los contadores de tokens y `done_reason`.
 * - Salida estructurada: `format` con el JSON Schema del esquema zod; la respuesta se valida igualmente con zod.
 * - El esfuerzo no tiene equivalente directo en Ollama y se ignora.
 * - `done_reason: "length"` (límite de tokens) → `ia_respuesta_invalida`. Sin conexión, modelo no descargado
 *   o error HTTP → `ia_no_disponible`. Nunca se registra el contenido.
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

export type OpcionesOllama = {
  url: string;
  modelo: string;
  /** Para las pruebas: un fetch simulado. */
  fetch?: typeof fetch;
};

type MensajeOllama = { role: "system" | "user" | "assistant"; content: string };

const trozo = z.object({
  model: z.string().optional(),
  message: z.object({ content: z.string().default("") }).optional(),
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
    registrarFalloIA({ proveedor: "ollama", motivo: "error_en_respuesta" });
    throw errorIA("ia_no_disponible", MENSAJES_IA.noDisponible);
  }
  return resultado.data;
}

function comprobarFin(final: Trozo): void {
  if (final.done_reason === "length") {
    registrarFalloIA({ proveedor: "ollama", motivo: "max_tokens" });
    throw errorIA("ia_respuesta_invalida", MENSAJES_IA.truncada);
  }
}

function traducirError(error: unknown, señal?: AbortSignal): Error {
  if (error instanceof ErrorApi || error instanceof IAAbortada) return error;
  if (señal?.aborted) return new IAAbortada();
  // fetch lanza TypeError si no hay conexión (Ollama apagado, nombre que no resuelve…).
  registrarFalloIA({ proveedor: "ollama", motivo: "conexion" });
  return errorIA("ia_no_disponible", MENSAJES_IA.noDisponible);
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

export function crearProveedorOllama({ url, modelo, fetch: fetchOllama = fetch }: OpcionesOllama): ProveedorIA {
  const base = url.replace(/\/+$/, "");

  async function pedir(cuerpo: Record<string, unknown>, señal?: AbortSignal): Promise<Response> {
    const respuesta = await fetchOllama(`${base}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: modelo, ...cuerpo }),
      signal: señal,
    });
    if (!respuesta.ok) {
      registrarFalloIA({ proveedor: "ollama", motivo: respuesta.status === 404 ? "modelo_no_descargado" : "http", estado: respuesta.status });
      await respuesta.body?.cancel();
      throw errorIA(
        "ia_no_disponible",
        respuesta.status === 404
          ? `El modelo «${modelo}» no está descargado en Ollama. Descárgalo con «ollama pull ${modelo}» o cambia OLLAMA_MODELO.`
          : MENSAJES_IA.noDisponible,
      );
    }
    return respuesta;
  }

  return {
    nombre: "ollama",

    async *conversar({ sistema, mensajes, señal }: PeticionConversacion): AsyncGenerator<string, ResultadoConversacion, void> {
      try {
        const respuesta = await pedir({ messages: aMensajes(sistema, mensajes), stream: true }, señal);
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

    async generarEstructurado<T>({ sistema, prompt, esquema, señal }: PeticionEstructurada<T>): Promise<ResultadoEstructurado<T>> {
      try {
        const respuesta = await pedir(
          { messages: aMensajes(sistema, [{ rol: "usuario", contenido: prompt }]), stream: false, format: esquemaJson(esquema) },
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
