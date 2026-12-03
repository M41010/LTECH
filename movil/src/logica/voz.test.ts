import { describe, expect, it, vi } from "vitest";
import { crearClienteApi, ErrorApi, type FetchApi, type PeticionHttp, type RespuestaHttp } from "./api";
import {
  anadirDictado,
  dudosasPresentes,
  ESTADO_GRABACION_INICIAL,
  estadoPermiso,
  formatoDuracion,
  formatoLectura,
  interpretarPreferenciaLectura,
  marcarDudosas,
  MAX_SEGUNDOS_GRABACION,
  MENSAJE_SIN_REPRODUCIR,
  palabrasMarcadas,
  type ParteAudio,
  pedirParteAudio,
  reducirGrabacion,
  ReproductorVoz,
  segundosGrabados,
  type Sonido,
  TIPO_GRABACION,
  transcribirGrabacion,
  valorPreferenciaLectura,
} from "./voz";

function respuesta(estado: number, cuerpo: unknown, cabeceras: Record<string, string> = {}, bytes?: Uint8Array): RespuestaHttp {
  const texto = typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo);
  const mapa = new Map(Object.entries(cabeceras).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    ok: estado >= 200 && estado < 300,
    status: estado,
    headers: { get: (n) => mapa.get(n.toLowerCase()) ?? null },
    text: async () => texto,
    arrayBuffer: bytes ? async () => bytes.slice().buffer : undefined,
  };
}

function cliente(responder: (url: string, p: PeticionHttp) => RespuestaHttp) {
  const llamadas: { url: string; peticion: PeticionHttp }[] = [];
  const fetch: FetchApi = async (url, peticion) => {
    llamadas.push({ url, peticion });
    return responder(url, peticion);
  };
  return { api: crearClienteApi({ base: "https://ltech.example", token: "tok", fetch }), llamadas };
}

describe("grabación", () => {
  it("pedir → grabar → parar → terminar; los pasos fuera de orden no hacen nada", () => {
    let e = reducirGrabacion(ESTADO_GRABACION_INICIAL, { tipo: "parar" });
    expect(e.fase).toBe("inactiva");
    e = reducirGrabacion(e, { tipo: "pedir" });
    expect(e.fase).toBe("pidiendo");
    e = reducirGrabacion(e, { tipo: "empezar", ahora: 1000 });
    expect(e).toEqual({ fase: "grabando", inicio: 1000, error: null });
    expect(reducirGrabacion(e, { tipo: "pedir" })).toBe(e);
    e = reducirGrabacion(e, { tipo: "parar" });
    expect(e.fase).toBe("transcribiendo");
    e = reducirGrabacion(e, { tipo: "fallo", mensaje: "Mal" });
    expect(e).toEqual({ fase: "inactiva", inicio: null, error: "Mal" });
    expect(reducirGrabacion(e, { tipo: "limpiar" }).error).toBeNull();
  });

  it("cuenta los segundos sin pasar del máximo y los escribe como 0:07", () => {
    const e = { fase: "grabando" as const, inicio: 0, error: null };
    expect(segundosGrabados(e, 7_900)).toBe(7);
    expect(segundosGrabados(e, 600_000)).toBe(MAX_SEGUNDOS_GRABACION);
    expect(segundosGrabados(ESTADO_GRABACION_INICIAL, 5000)).toBe(0);
    expect(formatoDuracion(7)).toBe("0:07");
    expect(formatoDuracion(60)).toBe("1:00");
  });

  it("permiso: concedido, se puede pedir o bloqueado (solo en ajustes)", () => {
    expect(estadoPermiso({ granted: true, canAskAgain: true })).toBe("concedido");
    expect(estadoPermiso({ granted: false, canAskAgain: true })).toBe("pedir");
    expect(estadoPermiso({ granted: false, canAskAgain: false })).toBe("bloqueado");
  });
});

describe("transcripción", () => {
  it("manda los bytes tal cual con audio/mp4 y el Bearer, y devuelve el texto", async () => {
    const { api, llamadas } = cliente(() => respuesta(200, { texto: "I'd like a coffee", confianzaMedia: 0.8, palabrasDudosas: [{ palabra: "coffee", confianza: 0.3 }] }));
    const datos = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]);
    const t = await transcribirGrabacion(api, "s 1", datos);
    expect(t.texto).toBe("I'd like a coffee");
    const { url, peticion } = llamadas[0]!;
    expect(url).toBe("https://ltech.example/api/sesiones/s%201/transcripcion");
    expect(peticion.method).toBe("POST");
    expect(peticion.body).toBe(datos);
    expect(peticion.headers["Content-Type"]).toBe(TIPO_GRABACION);
    expect(peticion.headers.Authorization).toBe("Bearer tok");
  });

  it("un error de la API llega con su mensaje; una respuesta sin forma, con uno propio", async () => {
    const mal = cliente(() => respuesta(415, { error: { codigo: "audio_invalido", mensaje: "No se ha podido leer la grabación." } }));
    await expect(transcribirGrabacion(mal.api, "s", new Uint8Array([1]))).rejects.toMatchObject({ codigo: "audio_invalido", mensaje: "No se ha podido leer la grabación." });
    const rara = cliente(() => respuesta(200, { hola: 1 }));
    await expect(transcribirGrabacion(rara.api, "s", new Uint8Array([1]))).rejects.toBeInstanceOf(ErrorApi);
  });

  it("junta lo dictado con lo escrito", () => {
    expect(anadirDictado("", "  Hello ")).toBe("Hello");
    expect(anadirDictado("I think ", "it's fine")).toBe("I think it's fine");
    expect(anadirDictado("Hola", "   ")).toBe("Hola");
  });

  it("marca las palabras dudosas que siguen en el texto, sin distinguir mayúsculas ni apóstrofos", () => {
    const dudosas = [
      { palabra: "coffee", confianza: 0.3 },
      { palabra: "I'd", confianza: 0.5 },
      { palabra: "borrada", confianza: 0.2 },
    ];
    expect(marcarDudosas("I’d like a Coffee, please", dudosas)).toEqual([
      { texto: "I’d", dudosa: true },
      { texto: " like a ", dudosa: false },
      { texto: "Coffee", dudosa: true },
      { texto: ", please", dudosa: false },
    ]);
    expect(dudosasPresentes("I'd like tea", dudosas)).toEqual([{ palabra: "I'd", confianza: 0.5 }]);
    expect(palabrasMarcadas("coffee and Coffee", dudosas)).toEqual(["coffee", "Coffee"]);
    expect(marcarDudosas("", dudosas)).toEqual([]);
  });
});

describe("leer en voz alta", () => {
  it("la preferencia se guarda como 1/0 y, sin valor, está apagada", () => {
    expect(interpretarPreferenciaLectura(null)).toBe(false);
    expect(interpretarPreferenciaLectura(valorPreferenciaLectura(true))).toBe(true);
    expect(interpretarPreferenciaLectura(valorPreferenciaLectura(false))).toBe(false);
  });

  it("WAV en iOS, Ogg en el resto", () => {
    expect(formatoLectura("ios")).toBe("wav");
    expect(formatoLectura("android")).toBe("ogg");
  });

  it("pide la parte con su formato y lee los bytes y X-Partes", async () => {
    const bytes = new Uint8Array([82, 73, 70, 70]);
    const { api, llamadas } = cliente(() => respuesta(200, "", { "X-Partes": "3", "Content-Type": "audio/wav" }, bytes));
    const parte = await pedirParteAudio(api, "s1", "m1", 1, "wav");
    expect(llamadas[0]!.url).toBe("https://ltech.example/api/sesiones/s1/mensajes/m1/audio?parte=1&formato=wav");
    expect(llamadas[0]!.peticion.method).toBe("POST");
    expect(llamadas[0]!.peticion.headers.Accept).toBe("audio/wav");
    expect(parte).toEqual({ datos: bytes, partes: 3, formato: "wav" });
  });
});

describe("reproductor", () => {
  function preparar(partes = 2, fallarEn?: number) {
    const pedidas: number[] = [];
    const pedirParte = vi.fn(async (_id: string, parte: number): Promise<ParteAudio> => {
      pedidas.push(parte);
      if (parte === fallarEn) throw new ErrorApi({ estado: 503, codigo: "voz_ocupada", mensaje: "El servicio de voz está ocupado." });
      return { datos: new Uint8Array([parte]), partes, formato: "ogg" };
    });
    const sonadas: string[] = [];
    let terminar: (() => void) | null = null;
    const sonido: Sonido = {
      sonar: (uri) =>
        new Promise<void>((resolve) => {
          sonadas.push(uri);
          terminar = resolve;
        }),
      parar: () => terminar?.(),
    };
    const creados: string[] = [];
    const borrados: string[] = [];
    const archivos = {
      crear: async (p: ParteAudio) => {
        const uri = `file:///cache/voz/${p.datos[0]}.ogg`;
        creados.push(uri);
        return uri;
      },
      borrar: (uri: string) => void borrados.push(uri),
    };
    const reproductor = new ReproductorVoz(pedirParte, sonido, archivos);
    const acabar = async () => {
      await vi.waitFor(() => expect(terminar).not.toBeNull());
      const t = terminar!;
      terminar = null;
      t();
    };
    return { reproductor, pedidas, sonadas, creados, borrados, acabar };
  }

  it("lee las partes en orden, pide la siguiente mientras suena y borra cada archivo", async () => {
    const p = preparar(2);
    const fin = p.reproductor.reproducir("m1");
    await p.acabar();
    expect(p.pedidas).toEqual([0, 1]);
    expect(p.reproductor.estado).toMatchObject({ mensajeId: "m1", fase: "sonando" });
    await p.acabar();
    await fin;
    expect(p.sonadas).toEqual(["file:///cache/voz/0.ogg", "file:///cache/voz/1.ogg"]);
    expect(p.borrados).toEqual(p.creados);
    expect(p.reproductor.estado).toEqual({ mensajeId: null, fase: "inactivo", error: null });
  });

  it("alternar sobre el mismo mensaje lo corta (y borra el archivo)", async () => {
    const p = preparar(1);
    const fin = p.reproductor.alternar("m1");
    await vi.waitFor(() => expect(p.reproductor.estado.fase).toBe("sonando"));
    await p.reproductor.alternar("m1");
    await fin;
    expect(p.reproductor.estado.fase).toBe("inactivo");
    expect(p.borrados).toEqual(p.creados);
  });

  it("si una parte falla, deja el mensaje de la API y no queda ningún archivo", async () => {
    const p = preparar(2, 1);
    const fin = p.reproductor.reproducir("m1");
    await p.acabar();
    await fin;
    expect(p.reproductor.estado).toEqual({ mensajeId: null, fase: "inactivo", error: "El servicio de voz está ocupado." });
    expect(p.borrados).toEqual(p.creados);
    p.reproductor.limpiarError();
    expect(p.reproductor.estado.error).toBeNull();
  });

  it("si el sistema no puede reproducir, un mensaje en español", async () => {
    const reproductor = new ReproductorVoz(
      async () => ({ datos: new Uint8Array([1]), partes: 1, formato: "ogg" }),
      { sonar: () => Promise.reject(new Error("códec")), parar: () => undefined },
      { crear: async () => "file:///x.ogg", borrar: () => undefined },
    );
    await reproductor.reproducir("m1");
    expect(reproductor.estado.error).toBe(MENSAJE_SIN_REPRODUCIR);
  });
});
