import { afterEach, describe, expect, it, vi } from "vitest";
import type { EventoTutor, Mensaje } from "@/lib/tipos";
import { ErrorApi } from "./api";
import {
  CODIGOS_SSE,
  enviarMensaje,
  eventosDelTutor,
  interpretarEvento,
  leerEventosSse,
  MENSAJE_CONEXION_CORTADA,
  type EventoSse,
} from "./sse";

const codificador = new TextEncoder();

/** Un flujo que entrega los trozos indicados, tal cual (texto o bytes). */
function flujo(trozos: (string | Uint8Array)[], { cortarAlFinal = false } = {}): ReadableStream<Uint8Array> {
  let i = 0;
  return new ReadableStream<Uint8Array>({
    pull(controlador) {
      if (i < trozos.length) {
        const trozo = trozos[i++];
        controlador.enqueue(typeof trozo === "string" ? codificador.encode(trozo) : trozo);
      } else if (cortarAlFinal) {
        controlador.error(new TypeError("network error"));
      } else {
        controlador.close();
      }
    },
  });
}

async function todos<T>(generador: AsyncIterable<T>): Promise<T[]> {
  const lista: T[] = [];
  for await (const x of generador) lista.push(x);
  return lista;
}

const mensaje = (rol: Mensaje["rol"], orden: number): Mensaje => ({
  id: `m${orden}`,
  orden,
  rol,
  contenido: rol === "usuario" ? "Hi!" : "Great, so tell me…",
  creadoEn: "2026-12-02T10:00:00.000Z",
});

const FIN = { mensajeUsuario: mensaje("usuario", 1), mensajeTutor: mensaje("tutor", 2) };

const RESPUESTA_COMPLETA = [
  'event: delta\ndata: {"texto":"Great, "}\n\n',
  'event: delta\ndata: {"texto":"so tell me…"}\n\n',
  `event: fin\ndata: ${JSON.stringify(FIN)}\n\n`,
].join("");

describe("leerEventosSse", () => {
  it("lee eventos con nombre y datos", async () => {
    expect(await todos(leerEventosSse(flujo([RESPUESTA_COMPLETA])))).toEqual<EventoSse[]>([
      { evento: "delta", datos: '{"texto":"Great, "}' },
      { evento: "delta", datos: '{"texto":"so tell me…"}' },
      { evento: "fin", datos: JSON.stringify(FIN) },
    ]);
  });

  it("da igual cómo lleguen partidos los trozos, incluso a mitad de un carácter", async () => {
    const bytes = codificador.encode(RESPUESTA_COMPLETA);
    const esperado = await todos(leerEventosSse(flujo([RESPUESTA_COMPLETA])));
    for (const tamano of [1, 2, 3, 7, 50]) {
      const trozos: Uint8Array[] = [];
      for (let i = 0; i < bytes.length; i += tamano) trozos.push(bytes.slice(i, i + tamano));
      expect(await todos(leerEventosSse(flujo(trozos)))).toEqual(esperado);
    }
  });

  it("acepta \\r\\n y \\r como fin de línea, aunque el \\r\\n llegue partido", async () => {
    const eventos = await todos(leerEventosSse(flujo(["event: delta\r\ndata: {\"texto\":\"a\"}\r", "\n\r\n", "data: x\r\r"])));
    expect(eventos).toEqual([
      { evento: "delta", datos: '{"texto":"a"}' },
      { evento: "message", datos: "x" },
    ]);
  });

  it("une varias líneas data, ignora comentarios, id, retry y bloques sin datos", async () => {
    const eventos = await todos(
      leerEventosSse(flujo([": ping\n\nid: 3\nretry: 1000\n\nevent: delta\ndata: uno\ndata:dos\n\n"])),
    );
    expect(eventos).toEqual([{ evento: "delta", datos: "uno\ndos" }]);
  });

  it("quita el BOM inicial y entrega el último evento aunque falte la línea en blanco", async () => {
    const eventos = await todos(leerEventosSse(flujo(["﻿event: fin\ndata: {}"])));
    expect(eventos).toEqual([{ evento: "fin", datos: "{}" }]);
  });
});

describe("interpretarEvento", () => {
  it("delta, fin y error", () => {
    expect(interpretarEvento({ evento: "delta", datos: '{"texto":"Hola"}' })).toEqual({ tipo: "delta", texto: "Hola" });
    expect(interpretarEvento({ evento: "fin", datos: JSON.stringify(FIN) })).toEqual({ tipo: "fin", ...FIN });
    expect(interpretarEvento({ evento: "error", datos: '{"codigo":"ia_no_disponible","mensaje":"El tutor no está disponible."}' })).toEqual({
      tipo: "error",
      codigo: "ia_no_disponible",
      mensaje: "El tutor no está disponible.",
    });
  });

  it("ignora eventos desconocidos", () => {
    expect(interpretarEvento({ evento: "message", datos: "{}" })).toBeNull();
    expect(interpretarEvento({ evento: "ping", datos: "{}" })).toBeNull();
  });

  it("datos ilegibles o incompletos → error en español", () => {
    for (const crudo of [
      { evento: "delta", datos: "no es json" },
      { evento: "delta", datos: '{"texto":3}' },
      { evento: "delta", datos: "null" },
      { evento: "fin", datos: '{"mensajeUsuario":{}}' },
    ]) {
      expect(interpretarEvento(crudo)).toMatchObject({ tipo: "error", codigo: CODIGOS_SSE.respuestaInvalida });
    }
  });

  it("un error sin mensaje recibe uno por defecto", () => {
    expect(interpretarEvento({ evento: "error", datos: "{}" })).toEqual({
      tipo: "error",
      codigo: "error_interno",
      mensaje: expect.stringMatching(/Vuelve a enviar/),
    });
  });
});

describe("eventosDelTutor", () => {
  it("entrega los delta y termina en fin", async () => {
    const eventos = await todos(eventosDelTutor(flujo([RESPUESTA_COMPLETA])));
    expect(eventos.map((e) => e.tipo)).toEqual(["delta", "delta", "fin"]);
  });

  it("deja de leer tras el primer fin o error", async () => {
    const eventos = await todos(
      eventosDelTutor(flujo(['event: error\ndata: {"codigo":"ia_rechazo","mensaje":"No puedo responder a eso."}\n\n', RESPUESTA_COMPLETA])),
    );
    expect(eventos).toEqual([{ tipo: "error", codigo: "ia_rechazo", mensaje: "No puedo responder a eso." }]);
  });

  it("si el flujo acaba sin fin, avisa de conexión cortada", async () => {
    const eventos = await todos(eventosDelTutor(flujo(['event: delta\ndata: {"texto":"Gre"}\n\n'])));
    expect(eventos.at(-1)).toEqual({ tipo: "error", codigo: CODIGOS_SSE.conexionCortada, mensaje: MENSAJE_CONEXION_CORTADA });
  });

  it("si la conexión se corta a mitad, también", async () => {
    const eventos = await todos(eventosDelTutor(flujo(['event: delta\ndata: {"texto":"Gre"}\n\n'], { cortarAlFinal: true })));
    expect(eventos.map((e) => e.tipo)).toEqual(["delta", "error"]);
    expect(eventos[1]).toMatchObject({ codigo: CODIGOS_SSE.conexionCortada });
  });

  it("si se cancela, termina sin avisar de nada", async () => {
    const controlador = new AbortController();
    controlador.abort();
    const eventos = await todos(eventosDelTutor(flujo([], { cortarAlFinal: true }), controlador.signal));
    expect(eventos).toEqual([]);
  });
});

describe("enviarMensaje", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("hace POST a la sesión con el contenido y entrega los eventos", async () => {
    const fetchFalso = vi.fn(
      async () => new Response(flujo([RESPUESTA_COMPLETA]), { status: 200, headers: { "Content-Type": "text/event-stream" } }),
    );
    vi.stubGlobal("fetch", fetchFalso);
    const eventos: EventoTutor[] = await todos(enviarMensaje("ses/1", "Hi!"));
    expect(eventos.map((e) => e.tipo)).toEqual(["delta", "delta", "fin"]);
    const [url, init] = fetchFalso.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/sesiones/ses%2F1/mensajes");
    expect(init).toMatchObject({ method: "POST", credentials: "include", body: JSON.stringify({ contenido: "Hi!" }) });
    expect(init.headers).toMatchObject({ Accept: "text/event-stream", "Content-Type": "application/json" });
  });

  it("si la API rechaza la petición, lanza ErrorApi", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { codigo: "sesion_cerrada", mensaje: "Esta sesión ya ha terminado." } }), {
            status: 409,
            headers: { "Content-Type": "application/json" },
          }),
      ),
    );
    await expect(todos(enviarMensaje("s1", "Hi!"))).rejects.toMatchObject({
      constructor: ErrorApi,
      estado: 409,
      codigo: "sesion_cerrada",
      mensaje: "Esta sesión ya ha terminado.",
    });
  });
});
