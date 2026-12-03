/**
 * Pruebas de contrato de los adaptadores de IA, sin red: un servidor HTTP local hace de API de Anthropic y de
 * Ollama. El SDK oficial y `fetch` hablan con él de verdad (cabeceras, cuerpo, SSE/NDJSON, reintentos), así que se
 * comprueba la petición exacta que saldría y la lectura de respuestas con la forma que documenta cada proveedor:
 *
 * - Anthropic: platform.claude.com/docs (streaming, structured outputs, refusals-and-fallback, errors). Los eventos
 *   SSE siguen la forma de una respuesta real de Opus 5.5: bloque `thinking` vacío con su firma, `ping`, texto,
 *   `message_delta` con el uso y, si hubo *fallback*, el bloque `fallback` y `usage.iterations`.
 * - Ollama: docs.ollama.com (`/api/chat`, errores): NDJSON, `message.thinking` aparte, `{"error": …}`.
 */
import assert from "node:assert/strict";
import { createServer, type IncomingHttpHeaders, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";
import Anthropic from "@anthropic-ai/sdk";
import { ErrorApi } from "../errores.js";
import { BETA_FALLBACK, crearProveedorAnthropic, MAX_TOKENS_CONVERSACION, MAX_TOKENS_ESTRUCTURADO } from "./anthropic.js";
import {
  esquemaJson,
  esquemaLeccion,
  esquemaResultadoEvaluacion,
  esquemaResultadoReevaluacion,
  esquemaSalidaAnalisis,
  esquemaSalidaAnalisisLeccion,
} from "./esquemas.js";
import { CONTEXTO_OLLAMA_POR_DEFECTO, crearProveedorOllama, KEEP_ALIVE_OLLAMA } from "./ollama.js";
import { consumirConversacion, IAAbortada, MENSAJES_IA, type ProveedorIA } from "./proveedor.js";

process.env.LTECH_SIN_REGISTRO = "1";

// ---------------------------------------------------------------------------------------------------------------
// Servidor local que graba las peticiones y responde con lo que diga cada prueba, en orden.

type Grabada = { metodo: string; ruta: string; cabeceras: IncomingHttpHeaders; cuerpo: Record<string, unknown> };
type Respuesta = (res: ServerResponse) => void;

let servidor: Server;
let url = "";
let grabadas: Grabada[] = [];
let respuestas: Respuesta[] = [];

before(async () => {
  servidor = createServer((req, res) => {
    let texto = "";
    req.setEncoding("utf8");
    req.on("data", (trozo: string) => (texto += trozo));
    req.on("end", () => {
      grabadas.push({ metodo: req.method ?? "", ruta: req.url ?? "", cabeceras: req.headers, cuerpo: texto ? (JSON.parse(texto) as Record<string, unknown>) : {} });
      const responder = respuestas.length > 1 ? respuestas.shift() : respuestas[0];
      if (!responder) {
        res.writeHead(500).end();
        return;
      }
      responder(res);
    });
  });
  await new Promise<void>((listo) => servidor.listen(0, "127.0.0.1", listo));
  url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});

after(() => {
  servidor.closeAllConnections();
  servidor.close();
});

beforeEach(() => {
  grabadas = [];
  respuestas = [];
});

const responderCon = (...lista: Respuesta[]) => (respuestas = lista);

const json = (estado: number, cuerpo: unknown, cabeceras: Record<string, string> = {}): Respuesta => (res) =>
  res.writeHead(estado, { "content-type": "application/json", ...cabeceras }).end(JSON.stringify(cuerpo));

const sse = (eventos: object[]): Respuesta => (res) => {
  res.writeHead(200, { "content-type": "text/event-stream", "request-id": "req_prueba" });
  for (const e of eventos) res.write(`event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`);
  res.end();
};

const ndjson = (lineas: object[]): Respuesta => (res) => {
  res.writeHead(200, { "content-type": "application/x-ndjson" });
  for (const l of lineas) res.write(`${JSON.stringify(l)}\n`);
  res.end();
};

async function codigoDe(promesa: Promise<unknown>): Promise<string> {
  try {
    await promesa;
  } catch (error) {
    if (error instanceof ErrorApi) return `${error.estado} ${error.codigo}: ${error.message}`;
    if (error instanceof IAAbortada) return "abortada";
    return `otro: ${String(error)}`;
  }
  return "sin error";
}

const INICIO = [{ rol: "usuario" as const, contenido: "[inicio]" }];

async function turno(ia: ProveedorIA, señal?: AbortSignal, alTrozo?: (t: string) => void) {
  const trozos: string[] = [];
  const resultado = await consumirConversacion(ia.conversar({ sistema: "Eres el tutor", mensajes: INICIO, esfuerzo: "low", señal }), (t) => {
    trozos.push(t);
    alTrozo?.(t);
  });
  return { trozos, resultado };
}

// ---------------------------------------------------------------------------------------------------------------
// Anthropic

const MODELO = "claude-opus-5-5";

const usoInicial = { input_tokens: 1200, cache_creation_input_tokens: 0, cache_read_input_tokens: 3800, output_tokens: 1, service_tier: "standard" };

const inicioMensaje = (modelo = MODELO) => ({
  type: "message_start",
  message: { id: "msg_01", type: "message", role: "assistant", model: modelo, content: [], stop_reason: null, stop_sequence: null, stop_details: null, usage: usoInicial },
});

/** Bloque `thinking` como llega en Opus 5.5 con `display` por defecto (`omitted`): texto vacío y firma. */
const pensamiento = (indice: number) => [
  { type: "content_block_start", index: indice, content_block: { type: "thinking", thinking: "", signature: "" } },
  { type: "content_block_delta", index: indice, delta: { type: "signature_delta", signature: "EqQBCkgIBxABGAIiQ...firma" } },
  { type: "content_block_stop", index: indice },
];

const textoSse = (indice: number, trozos: string[]) => [
  { type: "content_block_start", index: indice, content_block: { type: "text", text: "" } },
  ...trozos.map((text) => ({ type: "content_block_delta", index: indice, delta: { type: "text_delta", text } })),
  { type: "content_block_stop", index: indice },
];

const finMensaje = (stopReason: string, extra: { stop_details?: object; usage?: object } = {}) => [
  { type: "message_delta", delta: { stop_reason: stopReason, stop_sequence: null, stop_details: extra.stop_details ?? null }, usage: { output_tokens: 87, ...extra.usage } },
  { type: "message_stop" },
];

const respuestaNormal = (trozos: string[], stopReason = "end_turn") =>
  sse([inicioMensaje(), ...pensamiento(0), { type: "ping" }, ...textoSse(1, trozos), ...finMensaje(stopReason)]);

/** El proveedor con el SDK real contra el servidor local; con los reintentos por defecto del SDK (2). */
const anthropic = (maxRetries?: number) =>
  crearProveedorAnthropic({
    claveApi: "sk-ant-prueba",
    modelo: MODELO,
    cliente: new Anthropic({ apiKey: "sk-ant-prueba", baseURL: url, ...(maxRetries === undefined ? {} : { maxRetries }) }),
  });

/** Los reintentos del SDK esperan lo que diga `retry-after-ms`: sin espera en las pruebas. */
const SIN_ESPERA = { "retry-after-ms": "0" };
const errorApi = (estado: number, tipo: string, mensaje = "detalle interno", detalles?: object) =>
  json(estado, { type: "error", error: { type: tipo, message: mensaje, ...(detalles ? { details: detalles } : {}) }, request_id: "req_err" }, { ...SIN_ESPERA, "request-id": "req_err" });

describe("contrato Anthropic: la petición", () => {
  it("conversación: POST /v1/messages en streaming con cabeceras y cuerpo exactos", async () => {
    responderCon(respuestaNormal(["Hi ", "there!"]));
    await turno(anthropic());
    assert.equal(grabadas.length, 1);
    const [p] = grabadas;
    assert.ok(p);
    assert.equal(p.metodo, "POST");
    assert.equal(p.ruta, "/v1/messages");
    // El SDK 1.x manda la versión 2026-10-21 (sin temperature/top_p/top_k, que ahí son un 400) y la clave como Bearer.
    assert.equal(p.cabeceras["anthropic-version"], "2026-10-21");
    assert.equal(p.cabeceras["anthropic-beta"], BETA_FALLBACK);
    assert.ok(p.cabeceras.authorization === "Bearer sk-ant-prueba" || p.cabeceras["x-api-key"] === "sk-ant-prueba");
    assert.match(p.cabeceras["content-type"] ?? "", /application\/json/);
    assert.deepEqual(p.cuerpo, {
      model: MODELO,
      max_tokens: MAX_TOKENS_CONVERSACION,
      output_config: { effort: "low" },
      fallbacks: "default",
      system: [{ type: "text", text: "Eres el tutor", cache_control: { type: "ephemeral" } }],
      cache_control: { type: "ephemeral" },
      messages: [{ role: "user", content: "[inicio]" }],
      stream: true,
    });
  });

  it("salida estructurada: output_config.format con el JSON Schema de esquemaJson y esfuerzo alto", async () => {
    const evaluacion = { niveles: { comprension_oral: null, expresion_oral: null, lectura: "B2", escritura: "B1", gramatica: "B1", vocabulario: "B2" }, justificacion: "Bien." };
    responderCon(respuestaNormal([JSON.stringify(evaluacion)]));
    await anthropic().generarEstructurado({ sistema: "Eres examinador", prompt: "Evalúa", esquema: esquemaResultadoEvaluacion, esfuerzo: "high" });
    assert.deepEqual(grabadas[0]?.cuerpo, {
      model: MODELO,
      max_tokens: MAX_TOKENS_ESTRUCTURADO,
      output_config: { effort: "high", format: { type: "json_schema", schema: esquemaJson(esquemaResultadoEvaluacion) } },
      fallbacks: "default",
      system: [{ type: "text", text: "Eres examinador", cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: "Evalúa" }],
      stream: true,
    });
    assert.equal(grabadas[0]?.cabeceras["anthropic-beta"], BETA_FALLBACK);
  });
});

describe("contrato Anthropic: lectura de respuestas", () => {
  it("SSE con thinking vacío, ping y texto: entrega solo el texto, modelo y tokens (con caché)", async () => {
    responderCon(respuestaNormal(["Hi ", "there!"]));
    const { trozos, resultado } = await turno(anthropic());
    assert.deepEqual(trozos, ["Hi ", "there!"]);
    assert.deepEqual(resultado, { texto: "Hi there!", modelo: MODELO, tokens: { entrada: 5000, salida: 87 } });
  });

  it("fallback a mitad del stream: el texto sigue, responde el otro modelo y se suman todos los intentos", async () => {
    const iteraciones = [
      { type: "message", model: MODELO, input_tokens: 1200, output_tokens: 12, cache_read_input_tokens: 3800, cache_creation_input_tokens: 0 },
      { type: "fallback_message", model: "claude-opus-4-8", input_tokens: 5010, output_tokens: 30, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    ];
    responderCon(
      sse([
        inicioMensaje(),
        ...textoSse(0, ["Hel"]),
        {
          type: "content_block_start",
          index: 1,
          content_block: { type: "fallback", from: { model: MODELO }, to: { model: "claude-opus-4-8" }, trigger: { type: "refusal", category: "cyber" } },
        },
        { type: "content_block_stop", index: 1 },
        ...textoSse(2, ["lo!"]),
        ...finMensaje("end_turn", { usage: { output_tokens: 30, input_tokens: 5010, cache_read_input_tokens: 0, iterations: iteraciones } }),
      ]),
    );
    const { trozos, resultado } = await turno(anthropic());
    assert.deepEqual(trozos, ["Hel", "lo!"]);
    assert.deepEqual(resultado, { texto: "Hello!", modelo: "claude-opus-4-8", tokens: { entrada: 1200 + 3800 + 5010, salida: 42 } });
  });

  it("rechazo antes de cualquier salida (content vacío, stop_details) → 502 ia_rechazo", async () => {
    responderCon(sse([inicioMensaje(), ...finMensaje("refusal", { stop_details: { type: "refusal", category: "cyber", explanation: "…", recommended_model: null }, usage: { output_tokens: 0 } })]));
    assert.match(await codigoDe(turno(anthropic())), /^502 ia_rechazo/);
    responderCon(sse([inicioMensaje(), ...finMensaje("refusal", { stop_details: { type: "refusal", category: null, explanation: null } })]));
    assert.match(await codigoDe(anthropic().generarEstructurado({ prompt: "x", esquema: esquemaResultadoEvaluacion, esfuerzo: "high" })), /^502 ia_rechazo/);
  });

  it("max_tokens y ventana de contexto → 502 ia_respuesta_invalida (respuesta cortada)", async () => {
    for (const motivo of ["max_tokens", "model_context_window_exceeded"]) {
      responderCon(respuestaNormal(['{"niveles": {'], motivo));
      const codigo = await codigoDe(anthropic().generarEstructurado({ prompt: "x", esquema: esquemaResultadoEvaluacion, esfuerzo: "high" }));
      assert.equal(codigo, `502 ia_respuesta_invalida: ${MENSAJES_IA.truncada}`);
    }
  });

  it("salida estructurada en varios trozos y tras un thinking: se valida con zod; si no valida, ia_respuesta_invalida", async () => {
    const leccion = {
      titulo: "Il passato prossimo",
      objetivo: "Contar lo que hiciste ayer.",
      explicacion: "Se forma con avere o essere y el participio.",
      ejemplos: [
        { texto: "Ho mangiato.", traduccion: "He comido." },
        { texto: "Sono andata.", traduccion: "He ido." },
      ],
      ejercicios: [
        { enunciado: "Io (mangiare)", solucion: "Ho mangiato" },
        { enunciado: "Lei (andare)", solucion: "È andata" },
        { enunciado: "Noi (vedere)", solucion: "Abbiamo visto" },
      ],
      dialogo: [],
      conexionErrores: "Ayer confundiste avere y essere.",
      propuesta: "Cuéntame tu fin de semana.",
    };
    const texto = JSON.stringify(leccion);
    responderCon(respuestaNormal([texto.slice(0, 40), texto.slice(40, 90), texto.slice(90)]));
    const r = await anthropic().generarEstructurado({ prompt: "Lección", esquema: esquemaLeccion, esfuerzo: "medium" });
    assert.deepEqual(r.datos, leccion);
    assert.equal(r.modelo, MODELO);

    // El esquema enviado no impone «al menos 3 ejercicios» (minItems > 1 no se admite): si el modelo da 2, zod lo para.
    responderCon(respuestaNormal([JSON.stringify({ ...leccion, ejercicios: leccion.ejercicios.slice(0, 2) })]));
    assert.match(await codigoDe(anthropic().generarEstructurado({ prompt: "Lección", esquema: esquemaLeccion, esfuerzo: "medium" })), /^502 ia_respuesta_invalida/);
  });
});

describe("contrato Anthropic: errores y reintentos", () => {
  it("529 overloaded: el SDK reintenta 2 veces y luego → ia_no_disponible, sin el mensaje del proveedor", async () => {
    responderCon(errorApi(529, "overloaded_error"));
    const codigo = await codigoDe(turno(anthropic()));
    assert.equal(codigo, `502 ia_no_disponible: ${MENSAJES_IA.noDisponible}`);
    assert.equal(grabadas.length, 3, "1 intento + 2 reintentos del SDK");
  });

  it("529 y después 200: el reintento del SDK lo resuelve", async () => {
    responderCon(errorApi(529, "overloaded_error"), respuestaNormal(["Ok"]));
    const { resultado } = await turno(anthropic());
    assert.equal(resultado.texto, "Ok");
    assert.equal(grabadas.length, 2);
  });

  it("overloaded_error dentro del stream (tras el 200): no se reintenta → ia_no_disponible", async () => {
    responderCon(sse([inicioMensaje(), ...textoSse(0, ["Hi"]).slice(0, 2), { type: "error", error: { type: "overloaded_error", message: "Overloaded" } }]));
    const trozos: string[] = [];
    const codigo = await codigoDe(consumirConversacion(anthropic().conversar({ sistema: "s", mensajes: INICIO, esfuerzo: "low" }), (t) => trozos.push(t)));
    assert.equal(codigo, `502 ia_no_disponible: ${MENSAJES_IA.noDisponible}`);
    assert.deepEqual(trozos, ["Hi"]);
    assert.equal(grabadas.length, 1);
  });

  it("429, 401, 404 (modelo), 402 y límite de gasto → mensajes concretos", async () => {
    const casos: [Respuesta, string][] = [
      [errorApi(429, "rate_limit_error"), MENSAJES_IA.limite],
      [errorApi(401, "authentication_error"), MENSAJES_IA.credenciales],
      [errorApi(404, "not_found_error", "model: claude-opus-5-5x"), MENSAJES_IA.credenciales],
      [errorApi(402, "billing_error"), MENSAJES_IA.saldo],
      [errorApi(429, "rate_limit_error", "You have reached your API usage limits", { error_code: "enforced_spend_limit_reached" }), MENSAJES_IA.saldo],
      [errorApi(400, "invalid_request_error", "Your credit balance is too low to access the Anthropic API."), MENSAJES_IA.saldo],
    ];
    for (const [respuesta, mensaje] of casos) {
      responderCon(respuesta);
      assert.equal(await codigoDe(turno(anthropic(0))), `502 ia_no_disponible: ${mensaje}`);
    }
  });

  it("si la API no admite la beta de fallbacks (400 que la nombra), repite sin ella y no la vuelve a pedir", async () => {
    const ia = anthropic(0);
    responderCon(errorApi(400, "invalid_request_error", "fallbacks: Extra inputs are not permitted"), respuestaNormal(["Hola"]));
    const { resultado } = await turno(ia);
    assert.equal(resultado.texto, "Hola");
    assert.equal(grabadas.length, 2);
    assert.equal(grabadas[1]?.cabeceras["anthropic-beta"], undefined);
    assert.equal(grabadas[1]?.cuerpo.fallbacks, undefined);

    grabadas = [];
    responderCon(respuestaNormal(['{"niveles":{"comprension_oral":null,"expresion_oral":null,"lectura":"A1","escritura":"A1","gramatica":"A1","vocabulario":"A1"},"justificacion":"x"}']));
    await ia.generarEstructurado({ prompt: "x", esquema: esquemaResultadoEvaluacion, esfuerzo: "high" });
    assert.equal(grabadas.length, 1);
    assert.equal(grabadas[0]?.cuerpo.fallbacks, undefined, "ya no se pide en este proceso");
  });

  it("otro 400 no se repite → ia_no_disponible", async () => {
    responderCon(errorApi(400, "invalid_request_error", "output_config.format.schema: unsupported"));
    assert.equal(await codigoDe(turno(anthropic(0))), `502 ia_no_disponible: ${MENSAJES_IA.noDisponible}`);
    assert.equal(grabadas.length, 1);
  });

  it("la señal de cancelación corta el stream a mitad → IAAbortada", async () => {
    // El servidor manda el principio y se queda colgado: solo la señal puede terminar.
    responderCon((res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      for (const e of [inicioMensaje(), ...textoSse(0, ["Hi"]).slice(0, 2)]) res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
    });
    const control = new AbortController();
    assert.equal(await codigoDe(turno(anthropic(), control.signal, () => control.abort())), "abortada");
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Esquemas: lo que la documentación de structured outputs admite («JSON Schema limitations» y «Schema complexity
// limits»). Un esquema que no cumpla daría 400 en la primera llamada real.

const PALABRAS_NO_ADMITIDAS = ["minLength", "maxLength", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "maxItems", "oneOf", "not", "uniqueItems", "patternProperties", "if", "then", "else", "$schema"];

function problemasDelEsquema(raiz: unknown): { problemas: string[]; uniones: number; opcionales: number } {
  const problemas: string[] = [];
  let uniones = 0;
  let opcionales = 0;
  const visitar = (nodo: unknown, ruta: string): void => {
    if (!nodo || typeof nodo !== "object" || Array.isArray(nodo)) return;
    const s = nodo as Record<string, unknown>;
    for (const clave of Object.keys(s)) if (PALABRAS_NO_ADMITIDAS.includes(clave)) problemas.push(`${ruta}: ${clave}`);
    if ("$ref" in s) problemas.push(`${ruta}: $ref (recursivo o externo)`);
    if (s.anyOf) {
      uniones++;
      if ("type" in s || "properties" in s) problemas.push(`${ruta}: anyOf junto a type/properties`);
      (s.anyOf as unknown[]).forEach((v, i) => visitar(v, `${ruta}.anyOf[${i}]`));
    }
    if (Array.isArray(s.type)) uniones++;
    if (s.enum && !(s.enum as unknown[]).every((v) => v === null || typeof v !== "object")) problemas.push(`${ruta}: enum con tipos complejos`);
    if (typeof s.minItems === "number" && s.minItems > 1) problemas.push(`${ruta}: minItems ${s.minItems}`);
    if (s.type === "object") {
      if (s.additionalProperties !== false) problemas.push(`${ruta}: additionalProperties no es false`);
      const props = Object.keys((s.properties as object | undefined) ?? {});
      const requeridas = (s.required as string[] | undefined) ?? [];
      opcionales += props.filter((p) => !requeridas.includes(p)).length;
      for (const [nombre, sub] of Object.entries((s.properties as object | undefined) ?? {})) visitar(sub, `${ruta}.${nombre}`);
    }
    if (s.type === "array") visitar(s.items, `${ruta}[]`);
  };
  visitar(raiz, "$");
  return { problemas, uniones, opcionales };
}

describe("contrato Anthropic: esquemas de salida estructurada admitidos", () => {
  const esquemas = {
    evaluacion: esquemaResultadoEvaluacion,
    reevaluacion: esquemaResultadoReevaluacion,
    analisis: esquemaSalidaAnalisis,
    analisisLeccion: esquemaSalidaAnalisisLeccion,
    leccion: esquemaLeccion,
  };
  for (const [nombre, esquema] of Object.entries(esquemas)) {
    it(`${nombre}: sin palabras no admitidas, objetos cerrados, sin opcionales y ≤ 16 uniones`, () => {
      const { problemas, uniones, opcionales } = problemasDelEsquema(esquemaJson(esquema));
      assert.deepEqual(problemas, []);
      assert.equal(opcionales, 0, "todo requerido: el orden de las propiedades se conserva y no cuenta para el límite de 24");
      assert.ok(uniones <= 16, `uniones: ${uniones}`);
    });
  }

  it("lo quitado se anota en la descripción para que el modelo lo vea", () => {
    const schema = esquemaJson(esquemaLeccion) as { properties: Record<string, { description?: string }> };
    assert.match(schema.properties.ejercicios?.description ?? "", /minItems: 3/);
    assert.match(schema.properties.ejercicios?.description ?? "", /maxItems: 12/);
    assert.match(schema.properties.titulo?.description ?? "", /maxLength: 200/);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Ollama

const ollama = (opciones: { contexto?: number } = {}) => crearProveedorOllama({ url: `${url}/`, modelo: "qwen3:14b", ...opciones });

describe("contrato Ollama", () => {
  it("conversación: POST /api/chat con stream, think: false, keep_alive y num_ctx; ignora message.thinking", async () => {
    responderCon(
      ndjson([
        { model: "qwen3:14b", created_at: "2026-12-03T10:00:00Z", message: { role: "assistant", content: "", thinking: "Pienso…" }, done: false },
        { model: "qwen3:14b", created_at: "2026-12-03T10:00:00Z", message: { role: "assistant", content: "Ciao" }, done: false },
        { model: "qwen3:14b", created_at: "2026-12-03T10:00:01Z", message: { role: "assistant", content: "!" }, done: false },
        {
          model: "qwen3:14b", created_at: "2026-12-03T10:00:01Z", message: { role: "assistant", content: "" }, done: true, done_reason: "stop",
          total_duration: 1_000_000, load_duration: 10, prompt_eval_count: 321, prompt_eval_duration: 10, eval_count: 9, eval_duration: 10,
        },
      ]),
    );
    const { trozos, resultado } = await turno(ollama());
    assert.deepEqual(trozos, ["Ciao", "!"]);
    assert.deepEqual(resultado, { texto: "Ciao!", modelo: "qwen3:14b", tokens: { entrada: 321, salida: 9 } });
    const [p] = grabadas;
    assert.equal(p?.metodo, "POST");
    assert.equal(p?.ruta, "/api/chat");
    assert.deepEqual(p?.cuerpo, {
      model: "qwen3:14b",
      keep_alive: KEEP_ALIVE_OLLAMA,
      messages: [{ role: "system", content: "Eres el tutor" }, { role: "user", content: "[inicio]" }],
      stream: true,
      think: false,
      options: { num_ctx: CONTEXTO_OLLAMA_POR_DEFECTO },
    });
  });

  it("salida estructurada: format = JSON Schema, el esquema también en el prompt, temperature 0 y sin stream", async () => {
    const evaluacion = { niveles: { comprension_oral: null, expresion_oral: null, lectura: "A2", escritura: "A2", gramatica: "A1", vocabulario: "A2" }, justificacion: "Va bien." };
    responderCon(json(200, { model: "qwen3:14b", message: { role: "assistant", content: JSON.stringify(evaluacion), thinking: "…" }, done: true, done_reason: "stop", prompt_eval_count: 900, eval_count: 60 }));
    const r = await ollama({ contexto: 32_768 }).generarEstructurado({ sistema: "Examinador", prompt: "Evalúa", esquema: esquemaResultadoEvaluacion, esfuerzo: "high" });
    assert.deepEqual(r, { datos: evaluacion, modelo: "qwen3:14b", tokens: { entrada: 900, salida: 60 } });
    const c = grabadas[0]?.cuerpo as { format: unknown; stream: boolean; options: object; think?: unknown; messages: { content: string }[] };
    assert.deepEqual(c.format, esquemaJson(esquemaResultadoEvaluacion));
    assert.equal(c.stream, false);
    assert.deepEqual(c.options, { num_ctx: 32_768, temperature: 0 });
    assert.equal(c.think, undefined, "esfuerzo alto: el valor por defecto del modelo");
    assert.match(c.messages[1]?.content ?? "", /^Evalúa\n\nResponde solo con un objeto JSON que siga este JSON Schema:\n\{/);
  });

  it("modelo no descargado (404) → ia_no_disponible que dice cómo descargarlo", async () => {
    responderCon(json(404, { error: "model 'qwen3:14b' not found" }));
    assert.equal(
      await codigoDe(turno(ollama())),
      "502 ia_no_disponible: El modelo «qwen3:14b» no está descargado en Ollama. Descárgalo con «ollama pull qwen3:14b» o cambia OLLAMA_MODELO.",
    );
  });

  it("un modelo sin razonamiento rechaza think (400): se repite sin él y no se vuelve a enviar", async () => {
    const ia = ollama();
    const final = { model: "llama3", message: { role: "assistant", content: "Hi" }, done: true, done_reason: "stop", prompt_eval_count: 5, eval_count: 1 };
    responderCon(json(400, { error: '"llama3" does not support thinking' }), ndjson([final]));
    assert.equal((await turno(ia)).resultado.texto, "Hi");
    assert.equal(grabadas.length, 2);
    assert.equal(grabadas[0]?.cuerpo.think, false);
    assert.equal("think" in (grabadas[1]?.cuerpo ?? {}), false);
    grabadas = [];
    responderCon(ndjson([final]));
    await turno(ia);
    assert.equal("think" in (grabadas[0]?.cuerpo ?? {}), false);
  });

  it("error a mitad del stream (línea {error}) → ia_no_disponible; done_reason length → ia_respuesta_invalida", async () => {
    responderCon(ndjson([{ model: "qwen3:14b", message: { content: "Ci" }, done: false }, { error: "an error was encountered while running the model" }]));
    assert.match(await codigoDe(turno(ollama())), /^502 ia_no_disponible/);
    responderCon(ndjson([{ model: "qwen3:14b", message: { content: "Ci" }, done: true, done_reason: "length", eval_count: 3 }]));
    assert.equal(await codigoDe(turno(ollama())), `502 ia_respuesta_invalida: ${MENSAJES_IA.truncada}`);
  });

  it("sin conexión → ia_no_disponible que nombra la URL y OLLAMA_URL", async () => {
    // Un puerto que se acaba de cerrar: conexión rechazada.
    const cerrado = createServer();
    await new Promise<void>((listo) => cerrado.listen(0, "127.0.0.1", listo));
    const puerto = (cerrado.address() as AddressInfo).port;
    await new Promise((listo) => cerrado.close(listo));
    const ia = crearProveedorOllama({ url: `http://127.0.0.1:${puerto}`, modelo: "m" });
    assert.match(await codigoDe(turno(ia)), new RegExp(`^502 ia_no_disponible: La API no puede conectar con Ollama en http://127\\.0\\.0\\.1:${puerto}.*OLLAMA_URL`));
  });
});
