/**
 * Prueba de humo del proveedor de IA real, en un minuto: UNA llamada de conversación (streaming) y UNA salida
 * estructurada (el esquema real de la evaluación) por el mismo adaptador que usa la API (`src/ia/`). Escribe el
 * modelo que respondió, la latencia y los tokens. No toca la base de datos.
 *
 *   node scripts/probar-ia.mjs [--docker] [--todos-los-esquemas]
 *
 * Elige el proveedor por el entorno: `IA_PROVEEDOR=ollama` (con `OLLAMA_MODELO` y `OLLAMA_URL`) → Ollama; si no, con
 * `ANTHROPIC_API_KEY` → Anthropic (`IA_MODELO`, por defecto claude-opus-5-5). Con `--todos-los-esquemas` prueba
 * además los otros cuatro esquemas (análisis, análisis de lección, lección y reevaluación): una llamada por esquema.
 *
 * Es la consola de quien administra su instancia: si algo falla, además del mensaje que vería el alumno, enseña el
 * error tal cual lo devolvió el proveedor (sin la clave), que la API nunca escribe en sus registros.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { z } from "zod";
import { ErrorApi } from "../errores.js";
import { crearProveedorAnthropic } from "../ia/anthropic.js";
import {
  esquemaLeccion,
  esquemaResultadoEvaluacion,
  esquemaResultadoReevaluacion,
  esquemaSalidaAnalisis,
  esquemaSalidaAnalisisLeccion,
} from "../ia/esquemas.js";
import { CONTEXTO_OLLAMA_POR_DEFECTO, crearProveedorOllama } from "../ia/ollama.js";
import { consumirConversacion, type ProveedorIA, type Tokens } from "../ia/proveedor.js";

const argumentos = process.argv.slice(2);
const todos = argumentos.includes("--todos-los-esquemas");
const env = process.env;

/** El último error HTTP del proveedor, tal cual (para enseñarlo si la llamada falla). */
let ultimoError: string | undefined;
const fetchQueApunta: typeof fetch = async (entrada, init) => {
  const respuesta = await fetch(entrada, init);
  if (!respuesta.ok) {
    const texto = await respuesta.clone().text().catch(() => "");
    ultimoError = `HTTP ${respuesta.status} ${respuesta.headers.get("request-id") ?? ""} ${texto}`.slice(0, 2000);
  }
  return respuesta;
};

function elegirProveedor(): { ia: ProveedorIA; descripcion: string; pista: string } {
  if (env.IA_PROVEEDOR === "ollama") {
    const modelo = env.OLLAMA_MODELO?.trim();
    if (!modelo) throw new Error("IA_PROVEEDOR=ollama necesita OLLAMA_MODELO (p. ej. qwen3:14b, descargado antes con ollama pull).");
    const url = env.OLLAMA_URL?.trim() || "http://localhost:11434";
    const contexto = Number(env.OLLAMA_CONTEXTO) || CONTEXTO_OLLAMA_POR_DEFECTO;
    return {
      ia: crearProveedorOllama({ url, modelo, contexto, fetch: fetchQueApunta }),
      descripcion: `ollama · ${modelo} en ${url} · num_ctx ${contexto}`,
      pista:
        "Fuera de Docker, «ollama» no resuelve: usa OLLAMA_URL=http://localhost:11434 con Ollama instalado en el equipo, " +
        "o prueba dentro del contenedor con --docker.",
    };
  }
  const clave = env.ANTHROPIC_API_KEY?.trim();
  if (!clave) {
    throw new Error(
      "No hay nada que probar: define ANTHROPIC_API_KEY (Anthropic) o IA_PROVEEDOR=ollama y OLLAMA_MODELO (Ollama), " +
        "en el entorno o en .env.",
    );
  }
  const modelo = env.IA_MODELO?.trim() || "claude-opus-5-5";
  return {
    ia: crearProveedorAnthropic({ claveApi: clave, modelo, cliente: new Anthropic({ apiKey: clave, fetch: fetchQueApunta }) }),
    descripcion: `anthropic · ${modelo}${env.ANTHROPIC_BASE_URL ? ` en ${env.ANTHROPIC_BASE_URL}` : ""}`,
    pista: "401: clave mal copiada o revocada. 404: IA_MODELO no existe o tu cuenta no tiene acceso. 400 con «credit balance»: sin saldo.",
  };
}

const ms = (desde: number) => `${Math.round(performance.now() - desde)} ms`;
const tokens = (t: Tokens) => `${t.entrada} de entrada (con caché) · ${t.salida} de salida (con razonamiento)`;

async function probarConversacion(ia: ProveedorIA): Promise<void> {
  console.log("\n▶ Conversación (streaming, esfuerzo low)");
  const inicio = performance.now();
  let primero: string | undefined;
  process.stdout.write("  ");
  const r = await consumirConversacion(
    ia.conversar({
      sistema: "Eres un tutor de idiomas. Responde en una sola frase corta.",
      mensajes: [{ rol: "usuario", contenido: "Saluda en italiano." }],
      esfuerzo: "low",
    }),
    (trozo) => {
      primero ??= ms(inicio);
      process.stdout.write(trozo);
    },
  );
  console.log(`\n  modelo: ${r.modelo}\n  primer trozo: ${primero ?? "—"} · total: ${ms(inicio)}\n  tokens: ${tokens(r.tokens)}`);
}

async function probarEstructurado(ia: ProveedorIA, nombre: string, esquema: z.ZodType, prompt: string): Promise<void> {
  console.log(`\n▶ Salida estructurada: ${nombre} (esfuerzo low)`);
  const inicio = performance.now();
  const r = await ia.generarEstructurado({ prompt, esquema, esfuerzo: "low" });
  const datos = JSON.stringify(r.datos);
  console.log(`  ${datos.length > 300 ? `${datos.slice(0, 300)}…` : datos}`);
  console.log(`  modelo: ${r.modelo}\n  total: ${ms(inicio)}\n  tokens: ${tokens(r.tokens)}`);
}

const BREVE = "Esto es una prueba técnica de formato, no hay alumno. Rellena el JSON con el contenido más corto posible que cumpla el esquema, en español.";

async function principal(): Promise<number> {
  const { ia, descripcion, pista } = elegirProveedor();
  console.log(`Proveedor: ${descripcion}`);
  try {
    await probarConversacion(ia);
    await probarEstructurado(
      ia,
      "evaluación",
      esquemaResultadoEvaluacion,
      `${BREVE} Pon A2 en las destrezas con nivel, comprension_oral y expresion_oral a null y una justificación de cinco palabras.`,
    );
    if (todos) {
      await probarEstructurado(ia, "reevaluación", esquemaResultadoReevaluacion, `${BREVE} comprension_oral a null.`);
      await probarEstructurado(ia, "análisis", esquemaSalidaAnalisis, `${BREVE} Listas vacías salvo un error de ejemplo (clavePatron «en.prueba»).`);
      await probarEstructurado(ia, "análisis de lección", esquemaSalidaAnalisisLeccion, `${BREVE} Listas vacías.`);
      await probarEstructurado(ia, "lección", esquemaLeccion, `${BREVE} Una lección mínima de inglés: 2 ejemplos y 3 ejercicios.`);
    }
    console.log("\n✔ El proveedor responde y las salidas estructuradas validan. La API debería funcionar con esta configuración.");
    return 0;
  } catch (error) {
    console.error(`\n✖ ${error instanceof ErrorApi ? `${error.codigo}: ${error.message}` : error instanceof Error ? error.message : String(error)}`);
    if (ultimoError) console.error(`  Respuesta del proveedor: ${ultimoError}`);
    console.error(`  Pistas: ${pista}`);
    return 1;
  }
}

principal().then(
  (codigo) => process.exit(codigo),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  },
);
