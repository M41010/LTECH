import type { EventoTutor, Mensaje } from "@nucleo/tipos";
import { describe, expect, it } from "vitest";
import type { RespuestaHttp } from "./api";
import { CODIGOS_SSE, eventosDelTutor, interpretarEvento, LectorSse } from "./sse";

const MENSAJE_U: Mensaje = { id: "u1", orden: 2, rol: "usuario", contenido: "Hi", creadoEn: "2026-12-02T10:00:00Z" };
const MENSAJE_T: Mensaje = { id: "t1", orden: 3, rol: "tutor", contenido: "Hello!", creadoEn: "2026-12-02T10:00:01Z" };
const FLUJO = [
  ": latido\n\n",
  'event: delta\ndata: {"texto":"Hel"}\n\n',
  'event: delta\ndata: {"texto":"lo!"}\n\n',
  `event: fin\ndata: ${JSON.stringify({ mensajeUsuario: MENSAJE_U, mensajeTutor: MENSAJE_T })}\n\n`,
].join("");

/** Una respuesta con cuerpo en streaming, partido en los trozos que se le den (como bytes UTF-8). */
function respuestaConFlujo(trozos: string[], { cortar = false } = {}): RespuestaHttp {
  const codificador = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(control) {
      for (const trozo of trozos) control.enqueue(codificador.encode(trozo));
      if (cortar) control.error(new TypeError("Connection reset"));
      else control.close();
    },
  });
  return { ok: true, status: 200, headers: { get: () => null }, text: async () => trozos.join(""), body };
}

/** Sin `body`: un fetch sin streaming, que solo da el texto al final. */
function respuestaSinStreaming(texto: string): RespuestaHttp {
  return { ok: true, status: 200, headers: { get: () => null }, text: async () => texto, body: null };
}

async function todos(generador: AsyncGenerator<EventoTutor>): Promise<EventoTutor[]> {
  const eventos: EventoTutor[] = [];
  for await (const evento of generador) eventos.push(evento);
  return eventos;
}

describe("LectorSse (analizador incremental)", () => {
  it("entrega cada evento al llegar la línea en blanco, aunque venga partido en trozos", () => {
    const lector = new LectorSse();
    expect(lector.empujar("event: del")).toEqual([]);
    expect(lector.empujar('ta\ndata: {"tex')).toEqual([]);
    expect(lector.empujar('to":"a"}\n')).toEqual([]);
    expect(lector.empujar("\n")).toEqual([{ evento: "delta", datos: '{"texto":"a"}' }]);
  });

  it("admite \\r\\n y \\r, aunque el \\r\\n llegue partido entre dos trozos", () => {
    const lector = new LectorSse();
    expect(lector.empujar("data: uno\r")).toEqual([]);
    expect(lector.empujar("\n\r\n")).toEqual([{ evento: "message", datos: "uno" }]);
    // El \r final se retiene por si es medio \r\n: el evento sale con lo siguiente.
    expect(lector.empujar("data: dos\r\r")).toEqual([]);
    expect(lector.empujar("data: tres")).toEqual([{ evento: "message", datos: "dos" }]);
    expect(lector.terminar()).toEqual([{ evento: "message", datos: "tres" }]);
  });

  it("ignora comentarios, id y retry; une varias líneas data; quita el BOM", () => {
    const lector = new LectorSse();
    expect(lector.empujar("﻿: latido\nid: 3\nretry: 10\nevent: x\ndata: a\ndata:b\n\n")).toEqual([{ evento: "x", datos: "a\nb" }]);
  });

  it("al terminar entrega el último evento aunque falte la línea en blanco", () => {
    const lector = new LectorSse();
    lector.empujar('event: fin\ndata: {"a":1}');
    expect(lector.terminar()).toEqual([{ evento: "fin", datos: '{"a":1}' }]);
  });
});

describe("interpretarEvento", () => {
  it("delta, fin y error; datos ilegibles son un error; tipos desconocidos se ignoran", () => {
    expect(interpretarEvento({ evento: "delta", datos: '{"texto":"x"}' })).toEqual({ tipo: "delta", texto: "x" });
    expect(interpretarEvento({ evento: "delta", datos: "{roto" })).toMatchObject({ tipo: "error", codigo: CODIGOS_SSE.respuestaInvalida });
    expect(interpretarEvento({ evento: "fin", datos: '{"mensajeUsuario":{}}' })).toMatchObject({ tipo: "error" });
    expect(interpretarEvento({ evento: "error", datos: '{"codigo":"ia_no_disponible","mensaje":"La IA no responde."}' })).toEqual({
      tipo: "error",
      codigo: "ia_no_disponible",
      mensaje: "La IA no responde.",
    });
    expect(interpretarEvento({ evento: "nuevo_tipo", datos: "{}" })).toBeNull();
  });
});

describe("eventosDelTutor", () => {
  it("con streaming: los trozos según llegan y termina en fin, aunque los bytes partan un carácter", async () => {
    const texto = 'event: delta\ndata: {"texto":"¿Qué tal?"}\n\n' + `event: fin\ndata: ${JSON.stringify({ mensajeUsuario: MENSAJE_U, mensajeTutor: MENSAJE_T })}\n\n`;
    const bytes = new TextEncoder().encode(texto);
    // Corte en mitad de la «¿» (dos bytes en UTF-8).
    const body = new ReadableStream<Uint8Array>({
      start(control) {
        control.enqueue(bytes.slice(0, 26));
        control.enqueue(bytes.slice(26));
        control.close();
      },
    });
    const eventos = await todos(eventosDelTutor({ ok: true, status: 200, headers: { get: () => null }, text: async () => "", body }));
    expect(eventos).toEqual([
      { tipo: "delta", texto: "¿Qué tal?" },
      { tipo: "fin", mensajeUsuario: MENSAJE_U, mensajeTutor: MENSAJE_T },
    ]);
  });

  it("sin streaming (sin body): el mismo resultado, todo al final", async () => {
    const conFlujo = await todos(eventosDelTutor(respuestaConFlujo([FLUJO])));
    const sinFlujo = await todos(eventosDelTutor(respuestaSinStreaming(FLUJO)));
    expect(sinFlujo).toEqual(conFlujo);
    expect(sinFlujo.map((e) => e.tipo)).toEqual(["delta", "delta", "fin"]);
  });

  it("si el flujo acaba sin fin ni error, o se corta, entrega un error de conexión cortada", async () => {
    const sinFin = await todos(eventosDelTutor(respuestaConFlujo(['event: delta\ndata: {"texto":"a"}\n\n'])));
    expect(sinFin.at(-1)).toMatchObject({ tipo: "error", codigo: CODIGOS_SSE.conexionCortada });
    const cortado = await todos(eventosDelTutor(respuestaConFlujo(['event: delta\ndata: {"texto":"a"}\n\n'], { cortar: true })));
    expect(cortado.at(-1)).toMatchObject({ tipo: "error", codigo: CODIGOS_SSE.conexionCortada });
  });

  it("si lo cancela quien lo abrió, termina sin error", async () => {
    const control = new AbortController();
    control.abort();
    const eventos = await todos(eventosDelTutor(respuestaConFlujo([""], { cortar: true }), control.signal));
    expect(eventos).toEqual([]);
  });

  it("para en el primer error del servidor", async () => {
    const eventos = await todos(
      eventosDelTutor(respuestaConFlujo(['event: error\ndata: {"codigo":"ia_no_disponible","mensaje":"No."}\n\nevent: delta\ndata: {"texto":"x"}\n\n'])),
    );
    expect(eventos).toEqual([{ tipo: "error", codigo: "ia_no_disponible", mensaje: "No." }]);
  });
});
