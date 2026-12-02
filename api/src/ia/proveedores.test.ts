/**
 * Pruebas de los proveedores de IA sin red: el falso tal cual; Ollama y Anthropic con un `fetch` simulado
 * (para Anthropic, el SDK oficial de verdad hablando con un servidor fingido que responde SSE).
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import Anthropic from "@anthropic-ai/sdk";
import { ErrorApi } from "../errores.js";
import { BETA_FALLBACK, crearProveedorAnthropic, traducirErrorAnthropic } from "./anthropic.js";
import { esquemaLeccion, esquemaResultadoEvaluacion, esquemaSalidaAnalisis, esquemaSalidaAnalisisLeccion } from "./esquemas.js";
import { crearProveedorFalso, idiomaDelTexto, MODELO_FALSO } from "./falso.js";
import { crearProveedorOllama } from "./ollama.js";
import { consumirConversacion, IAAbortada, type ProveedorIA } from "./proveedor.js";

process.env.LTECH_SIN_REGISTRO = "1";

const INICIO = [{ rol: "usuario" as const, contenido: "[inicio]" }];

async function codigoDe(promesa: Promise<unknown>): Promise<string> {
  try {
    await promesa;
  } catch (error) {
    if (error instanceof ErrorApi) return `${error.estado} ${error.codigo}`;
    if (error instanceof IAAbortada) return "abortada";
    return `otro: ${String(error)}`;
  }
  return "sin error";
}

async function turno(ia: ProveedorIA, sistema: string, señal?: AbortSignal) {
  const trozos: string[] = [];
  const resultado = await consumirConversacion(ia.conversar({ sistema, mensajes: INICIO, esfuerzo: "low", señal }), (t) => trozos.push(t));
  return { trozos, resultado };
}

/** Respuesta en streaming a partir de trozos de texto. */
function respuestaEnTrozos(trozos: string[], tipo: string, estado = 200): Response {
  const bytes = new TextEncoder();
  const cuerpo = new ReadableStream<Uint8Array>({
    start(controlador) {
      for (const t of trozos) controlador.enqueue(bytes.encode(t));
      controlador.close();
    },
  });
  return new Response(cuerpo, { status: estado, headers: { "content-type": tipo } });
}

describe("proveedor falso", () => {
  const ia = crearProveedorFalso();

  it("deduce el idioma del prompt", () => {
    assert.equal(idiomaDelTexto("Eres el tutor personal de italiano de Lucía, hispanohablante"), "it");
    assert.equal(idiomaDelTexto("prueba de nivel de Francés"), "fr");
    assert.equal(idiomaDelTexto("profesor experto de alemán"), "de");
    assert.equal(idiomaDelTexto("sin idioma"), "en");
  });

  it("conversa en el idioma de la sesión, en trozos, de forma determinista", async () => {
    const a = await turno(ia, "Eres el tutor personal de italiano de Lucía");
    const b = await turno(ia, "Eres el tutor personal de italiano de Lucía");
    assert.match(a.resultado.texto, /^Ciao!/);
    assert.ok(a.trozos.length > 3);
    assert.equal(a.trozos.join(""), a.resultado.texto);
    assert.deepEqual(a, b);
    assert.equal(a.resultado.modelo, MODELO_FALSO);
    const siguiente = await consumirConversacion(
      ia.conversar({ sistema: "tutor de alemán", mensajes: [...INICIO, { rol: "tutor", contenido: "Hallo!" }, { rol: "usuario", contenido: "Hallo" }], esfuerzo: "low" }),
    );
    assert.match(siguiente.texto, /interessant/);
  });

  it("devuelve un análisis y una evaluación válidos según el esquema pedido", async () => {
    const analisis = await ia.generarEstructurado({ prompt: "profesor experto de francés\n- fr.eleccion-de-palabra: …", esquema: esquemaSalidaAnalisis, esfuerzo: "high" });
    assert.equal(analisis.datos.errores.length, 2);
    assert.ok(analisis.datos.errores.every((e) => e.clavePatron.startsWith("fr.")));
    assert.deepEqual(analisis.datos.errores.map((e) => e.nuevo), [true, false], "nuevo: false si la clave ya estaba en el prompt");
    assert.equal(analisis.datos.expresionesNuevas.length, 2);
    const evaluacion = await ia.generarEstructurado({ prompt: "prueba de inglés", esquema: esquemaResultadoEvaluacion, esfuerzo: "high" });
    assert.equal(evaluacion.datos.niveles.comprension_oral, null);
    assert.equal(evaluacion.datos.niveles.lectura, "B2");
  });

  it("devuelve una lección en el idioma pedido y un análisis de lección con los objetivos cumplidos", async () => {
    const leccion = await ia.generarEstructurado({ prompt: "profesor experto de alemán", esquema: esquemaLeccion, esfuerzo: "medium" });
    assert.ok(leccion.datos.ejercicios.length >= 3);
    assert.match(leccion.datos.ejemplos[0]?.texto ?? "", /ich heiße/);
    const analisis = await ia.generarEstructurado({ prompt: "profesor experto de alemán", esquema: esquemaSalidaAnalisisLeccion, esfuerzo: "high" });
    assert.equal(analisis.datos.objetivosCumplidos, true);
    assert.ok(analisis.datos.errores.every((e) => e.clavePatron.startsWith("de.")));
  });

  it("respeta la señal de cancelación", async () => {
    assert.equal(await codigoDe(turno(ia, "tutor", AbortSignal.abort())), "abortada");
  });
});

describe("proveedor Ollama (fetch simulado)", () => {
  type Llamada = { url: string; cuerpo: Record<string, unknown> };
  const simular = (respuesta: () => Response) => {
    const llamadas: Llamada[] = [];
    const fetchFalso: typeof fetch = (url, init) => {
      llamadas.push({ url: url instanceof Request ? url.url : url.toString(), cuerpo: JSON.parse(init?.body as string) as Record<string, unknown> });
      return Promise.resolve(respuesta());
    };
    return { llamadas, ia: crearProveedorOllama({ url: "http://ollama:11434/", modelo: "qwen3:14b", fetch: fetchFalso }) };
  };
  const linea = (o: object) => `${JSON.stringify(o)}\n`;

  it("conversa en streaming NDJSON, también con líneas partidas entre trozos", async () => {
    const final = linea({ model: "qwen3:14b", message: { content: "" }, done: true, done_reason: "stop", prompt_eval_count: 12, eval_count: 4 });
    const { llamadas, ia } = simular(() =>
      respuestaEnTrozos([linea({ message: { content: "Hello " }, done: false }).slice(0, 10), linea({ message: { content: "Hello " }, done: false }).slice(10), linea({ message: { content: "there!" }, done: false }), final], "application/x-ndjson"),
    );
    const { trozos, resultado } = await turno(ia, "sistema");
    assert.deepEqual(trozos, ["Hello ", "there!"]);
    assert.deepEqual(resultado, { texto: "Hello there!", modelo: "qwen3:14b", tokens: { entrada: 12, salida: 4 } });
    assert.equal(llamadas[0]?.url, "http://ollama:11434/api/chat");
    assert.deepEqual(llamadas[0]?.cuerpo.messages, [{ role: "system", content: "sistema" }, { role: "user", content: "[inicio]" }]);
    assert.equal(llamadas[0]?.cuerpo.stream, true);
  });

  it("límite de tokens → ia_respuesta_invalida; cuerpo cortado → ia_respuesta_invalida", async () => {
    const largo = simular(() => respuestaEnTrozos([linea({ message: { content: "a" }, done: true, done_reason: "length" })], "application/x-ndjson"));
    assert.equal(await codigoDe(turno(largo.ia, "s")), "502 ia_respuesta_invalida");
    const cortado = simular(() => respuestaEnTrozos([linea({ message: { content: "a" }, done: false })], "application/x-ndjson"));
    assert.equal(await codigoDe(turno(cortado.ia, "s")), "502 ia_respuesta_invalida");
  });

  it("modelo no descargado o sin conexión → ia_no_disponible", async () => {
    const sinModelo = simular(() => new Response('{"error":"model not found"}', { status: 404 }));
    assert.equal(await codigoDe(turno(sinModelo.ia, "s")), "502 ia_no_disponible");
    const caido = crearProveedorOllama({ url: "http://ollama:11434", modelo: "m", fetch: () => Promise.reject(new TypeError("fetch failed")) });
    assert.equal(await codigoDe(turno(caido, "s")), "502 ia_no_disponible");
  });

  it("salida estructurada con format = JSON Schema, validada con zod", async () => {
    const evaluacion = { niveles: { comprension_oral: null, expresion_oral: null, lectura: "B1", escritura: "A2", gramatica: "A2", vocabulario: "B1" }, justificacion: "Bien." };
    const { llamadas, ia } = simular(() => new Response(JSON.stringify({ model: "qwen3:14b", message: { content: JSON.stringify(evaluacion) }, done: true, done_reason: "stop" })));
    const r = await ia.generarEstructurado({ prompt: "evalúa", esquema: esquemaResultadoEvaluacion, esfuerzo: "high" });
    assert.deepEqual(r.datos, evaluacion);
    const format = llamadas[0]?.cuerpo.format as { type: string; additionalProperties: boolean };
    assert.equal(format.type, "object");
    assert.equal(format.additionalProperties, false);
    assert.equal(llamadas[0]?.cuerpo.stream, false);

    const mal = simular(() => new Response(JSON.stringify({ message: { content: '{"niveles":' }, done: true })));
    assert.equal(await codigoDe(mal.ia.generarEstructurado({ prompt: "x", esquema: esquemaResultadoEvaluacion, esfuerzo: "high" })), "502 ia_respuesta_invalida");
  });
});

describe("proveedor Anthropic (SDK con fetch simulado)", () => {
  type Peticion = { cabeceras: Headers; cuerpo: Record<string, unknown> };

  const sse = (eventos: object[]) =>
    eventos.map((e) => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`);

  const mensajeSse = (textos: string[], stopReason: string, modelo = "claude-opus-5-5") =>
    sse([
      {
        type: "message_start",
        message: {
          id: "msg_1", type: "message", role: "assistant", model: modelo, content: [], stop_reason: null, stop_sequence: null,
          usage: { input_tokens: 100, output_tokens: 1, cache_creation_input_tokens: 20, cache_read_input_tokens: 300 },
        },
      },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      ...textos.map((text) => ({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text } })),
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 42 } },
      { type: "message_stop" },
    ]);

  const simular = (respuesta: () => Response) => {
    const peticiones: Peticion[] = [];
    const cliente = new Anthropic({
      apiKey: "sk-ant-prueba",
      maxRetries: 0,
      fetch: (_url: string | URL | Request, init?: RequestInit) => {
        peticiones.push({ cabeceras: new Headers(init?.headers), cuerpo: JSON.parse(init?.body as string) as Record<string, unknown> });
        return Promise.resolve(respuesta());
      },
    });
    return { peticiones, ia: crearProveedorAnthropic({ claveApi: "sk-ant-prueba", modelo: "claude-opus-5-5", cliente }) };
  };

  it("conversa en streaming con esfuerzo bajo, caché del system prompt y fallbacks del servidor", async () => {
    const { peticiones, ia } = simular(() => respuestaEnTrozos(mensajeSse(["Hi ", "there!"], "end_turn"), "text/event-stream"));
    const { trozos, resultado } = await turno(ia, "Eres el tutor");
    assert.deepEqual(trozos, ["Hi ", "there!"]);
    assert.deepEqual(resultado, { texto: "Hi there!", modelo: "claude-opus-5-5", tokens: { entrada: 420, salida: 42 } });

    const [peticion] = peticiones;
    assert.ok(peticion);
    assert.match(peticion.cabeceras.get("anthropic-beta") ?? "", new RegExp(BETA_FALLBACK));
    const c = peticion.cuerpo;
    assert.equal(c.model, "claude-opus-5-5");
    assert.equal(c.stream, true);
    assert.equal(c.fallbacks, "default");
    assert.deepEqual(c.output_config, { effort: "low" });
    assert.deepEqual(c.system, [{ type: "text", text: "Eres el tutor", cache_control: { type: "ephemeral" } }]);
    assert.deepEqual(c.cache_control, { type: "ephemeral" }, "caché automática del historial");
    assert.deepEqual(c.messages, [{ role: "user", content: "[inicio]" }]);
    assert.equal(c.thinking, undefined, "razonamiento adaptativo: no se envía thinking");
  });

  it("stop_reason refusal → ia_rechazo; max_tokens → ia_respuesta_invalida", async () => {
    const rechazo = simular(() => respuestaEnTrozos(mensajeSse([], "refusal"), "text/event-stream"));
    assert.equal(await codigoDe(turno(rechazo.ia, "s")), "502 ia_rechazo");
    const cortada = simular(() => respuestaEnTrozos(mensajeSse(["Hi"], "max_tokens"), "text/event-stream"));
    assert.equal(await codigoDe(turno(cortada.ia, "s")), "502 ia_respuesta_invalida");
  });

  it("salida estructurada: output_config.format con JSON Schema, esfuerzo alto y validación zod", async () => {
    const evaluacion = { niveles: { comprension_oral: null, expresion_oral: null, lectura: "C1", escritura: "B2", gramatica: "B2", vocabulario: "C1" }, justificacion: "Muy bien." };
    const json = JSON.stringify(evaluacion);
    const { peticiones, ia } = simular(() => respuestaEnTrozos(mensajeSse([json.slice(0, 20), json.slice(20)], "end_turn"), "text/event-stream"));
    const r = await ia.generarEstructurado({ prompt: "Evalúa", esquema: esquemaResultadoEvaluacion, esfuerzo: "high" });
    assert.deepEqual(r.datos, evaluacion);
    const config = peticiones[0]?.cuerpo.output_config as { effort: string; format: { type: string; schema: { additionalProperties: boolean } } };
    assert.equal(config.effort, "high");
    assert.equal(config.format.type, "json_schema");
    assert.equal(config.format.schema.additionalProperties, false);
    assert.equal(peticiones[0]?.cuerpo.fallbacks, "default");

    const truncada = simular(() => respuestaEnTrozos(mensajeSse([json.slice(0, 30)], "end_turn"), "text/event-stream"));
    assert.equal(await codigoDe(truncada.ia.generarEstructurado({ prompt: "x", esquema: esquemaResultadoEvaluacion, esfuerzo: "high" })), "502 ia_respuesta_invalida");
  });

  it("errores HTTP del SDK (429, 529, 401) → ia_no_disponible con mensajes distintos", async () => {
    const error = (estado: number, tipo: string) => () =>
      new Response(JSON.stringify({ type: "error", error: { type: tipo, message: "detalle interno" } }), { status: estado, headers: { "content-type": "application/json" } });
    for (const [estado, tipo, patron] of [[429, "rate_limit_error", /límite de uso/], [529, "overloaded_error", /no está disponible/], [401, "authentication_error", /ANTHROPIC_API_KEY/]] as const) {
      const { ia } = simular(error(estado, tipo));
      try {
        await turno(ia, "s");
        assert.fail("debía fallar");
      } catch (e) {
        assert.ok(e instanceof ErrorApi, String(e));
        assert.equal(e.codigo, "ia_no_disponible");
        assert.match(e.message, patron);
        assert.doesNotMatch(e.message, /detalle interno/, "el mensaje del proveedor no llega al usuario");
      }
    }
  });

  it("traduce los errores de conexión y la cancelación", () => {
    const conexion = traducirErrorAnthropic(new Anthropic.APIConnectionError({ message: "ECONNRESET" }));
    assert.ok(conexion instanceof ErrorApi && conexion.codigo === "ia_no_disponible");
    assert.ok(traducirErrorAnthropic(new Anthropic.APIUserAbortError()) instanceof IAAbortada);
    const propio = new ErrorApi(502, "ia_rechazo", "x");
    assert.equal(traducirErrorAnthropic(propio), propio);
  });
});
