import { afterEach, describe, expect, it, vi } from "vitest";
import { ErrorApi } from "./api";
import {
  anadirDictado,
  CLAVE_LECTURA,
  dudosasPresentes,
  elegirTipoGrabacion,
  ESTADO_GRABACION_INICIAL,
  formatoDuracion,
  guardarPreferenciaLectura,
  leerPreferenciaLectura,
  marcarDudosas,
  MAX_SEGUNDOS_GRABACION,
  MENSAJE_SIN_REPRODUCIR,
  mensajeErrorMicrofono,
  pedirParteAudio,
  reducirGrabacion,
  ReproductorVoz,
  segundosGrabados,
  type Sonido,
  transcribirGrabacion,
} from "./voz";

afterEach(() => vi.unstubAllGlobals());

describe("estado de la grabación", () => {
  it("inactiva → pidiendo → grabando → transcribiendo → inactiva", () => {
    let e = reducirGrabacion(ESTADO_GRABACION_INICIAL, { tipo: "pedir" });
    expect(e.fase).toBe("pidiendo");
    e = reducirGrabacion(e, { tipo: "empezar", ahora: 1000 });
    expect(e).toEqual({ fase: "grabando", inicio: 1000, error: null });
    e = reducirGrabacion(e, { tipo: "parar" });
    expect(e.fase).toBe("transcribiendo");
    expect(reducirGrabacion(e, { tipo: "terminar" })).toEqual(ESTADO_GRABACION_INICIAL);
  });

  it("ignora las acciones fuera de su fase (doble clic, parar sin grabar)", () => {
    const grabando = reducirGrabacion(reducirGrabacion(ESTADO_GRABACION_INICIAL, { tipo: "pedir" }), { tipo: "empezar", ahora: 5 });
    expect(reducirGrabacion(grabando, { tipo: "pedir" })).toBe(grabando);
    expect(reducirGrabacion(ESTADO_GRABACION_INICIAL, { tipo: "parar" })).toBe(ESTADO_GRABACION_INICIAL);
    expect(reducirGrabacion(ESTADO_GRABACION_INICIAL, { tipo: "empezar", ahora: 1 })).toBe(ESTADO_GRABACION_INICIAL);
  });

  it("un fallo vuelve a inactiva con el mensaje; limpiar lo quita; pedir otra vez también", () => {
    const fallo = reducirGrabacion({ fase: "pidiendo", inicio: null, error: null }, { tipo: "fallo", mensaje: "sin permiso" });
    expect(fallo).toEqual({ fase: "inactiva", inicio: null, error: "sin permiso" });
    expect(reducirGrabacion(fallo, { tipo: "limpiar" }).error).toBeNull();
    expect(reducirGrabacion(fallo, { tipo: "pedir" })).toEqual({ fase: "pidiendo", inicio: null, error: null });
  });

  it("cuenta los segundos sin pasar del máximo y los formatea", () => {
    const e = { fase: "grabando" as const, inicio: 10_000, error: null };
    expect(segundosGrabados(e, 17_900)).toBe(7);
    expect(segundosGrabados(e, 10_000 + 500_000)).toBe(MAX_SEGUNDOS_GRABACION);
    expect(segundosGrabados(ESTADO_GRABACION_INICIAL, 99)).toBe(0);
    expect(formatoDuracion(7)).toBe("0:07");
    expect(formatoDuracion(60)).toBe("1:00");
  });

  it("elige el primer formato que admite el navegador", () => {
    expect(elegirTipoGrabacion(() => true)).toBe("audio/webm;codecs=opus");
    expect(elegirTipoGrabacion((t) => t === "audio/mp4")).toBe("audio/mp4");
    expect(elegirTipoGrabacion(() => false)).toBe("");
  });

  it("mensajes claros para cada fallo del micrófono", () => {
    expect(mensajeErrorMicrofono(new DOMException("x", "NotAllowedError"))).toMatch(/No hay permiso para usar el micrófono/);
    expect(mensajeErrorMicrofono({ name: "NotFoundError" })).toMatch(/No se encuentra ningún micrófono/);
    expect(mensajeErrorMicrofono({ name: "NotReadableError" })).toMatch(/ocupado/);
    expect(mensajeErrorMicrofono({ name: "SinSoporte" })).toMatch(/HTTPS/);
    expect(mensajeErrorMicrofono(new Error("raro"))).toMatch(/No se ha podido grabar/);
  });

  it("añade lo dictado a lo que ya había escrito", () => {
    expect(anadirDictado("", " Hello there ")).toBe("Hello there");
    expect(anadirDictado("I think  ", "it works")).toBe("I think it works");
    expect(anadirDictado("Hola", "  ")).toBe("Hola");
  });
});

describe("transcripción", () => {
  it("manda el audio crudo con su tipo a la API y devuelve la transcripción", async () => {
    const fetchFalso = vi.fn(async () => Response.json({ texto: "Hello", confianzaMedia: 0.9, palabrasDudosas: [] }));
    vi.stubGlobal("fetch", fetchFalso);
    const audio = new Blob([new Uint8Array([1, 2, 3])], { type: "audio/webm;codecs=opus" });
    await expect(transcribirGrabacion("s 1", audio)).resolves.toEqual({ texto: "Hello", confianzaMedia: 0.9, palabrasDudosas: [] });
    const [url, init] = fetchFalso.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/sesiones/s%201/transcripcion");
    expect(init.method).toBe("POST");
    expect(init.body).toBe(audio);
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("audio/webm;codecs=opus");
  });

  it("los errores de la API llegan con su mensaje (p. ej. voz ocupada)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: { codigo: "voz_ocupada", mensaje: "Espera unos segundos." } }, { status: 503 })));
    await expect(transcribirGrabacion("s1", new Blob(["x"], { type: "audio/ogg" }))).rejects.toMatchObject({ codigo: "voz_ocupada", mensaje: "Espera unos segundos." });
  });
});

describe("palabras dudosas", () => {
  const dudosas = [
    { palabra: "coffee", confianza: 0.3 },
    { palabra: "I’d", confianza: 0.5 },
  ];

  it("marca las que siguen en el texto, como palabras enteras y sin distinguir mayúsculas", () => {
    expect(marcarDudosas("I'd like a Coffee, not coffeehouse.", dudosas)).toEqual([
      { texto: "I'd", dudosa: true },
      { texto: " like a ", dudosa: false },
      { texto: "Coffee", dudosa: true },
      { texto: ", not coffeehouse.", dudosa: false },
    ]);
    expect(marcarDudosas("Nada", [])).toEqual([{ texto: "Nada", dudosa: false }]);
    expect(marcarDudosas("", dudosas)).toEqual([]);
  });

  it("dudosasPresentes: solo las que siguen tras editar", () => {
    expect(dudosasPresentes("I would like tea", dudosas)).toEqual([]);
    expect(dudosasPresentes("Coffee please", dudosas)).toEqual([{ palabra: "coffee", confianza: 0.3 }]);
  });
});

describe("preferencia «Leer respuestas en voz alta»", () => {
  it("se guarda y se lee; sin almacenamiento o si falla, apagada y sin romper", () => {
    const datos = new Map<string, string>();
    const almacen = { getItem: (k: string) => datos.get(k) ?? null, setItem: (k: string, v: string) => void datos.set(k, v) };
    expect(leerPreferenciaLectura(almacen)).toBe(false);
    guardarPreferenciaLectura(true, almacen);
    expect(datos.get(CLAVE_LECTURA)).toBe("1");
    expect(leerPreferenciaLectura(almacen)).toBe(true);
    const roto = {
      getItem: () => {
        throw new Error("bloqueado");
      },
      setItem: () => {
        throw new Error("bloqueado");
      },
    };
    expect(leerPreferenciaLectura(roto)).toBe(false);
    expect(() => guardarPreferenciaLectura(true, roto)).not.toThrow();
    expect(leerPreferenciaLectura(undefined)).toBe(false);
  });
});

describe("audio de un mensaje del tutor", () => {
  it("pide la parte con POST y lee cuántas hay", async () => {
    const fetchFalso = vi.fn(async () => new Response(new Uint8Array([79, 103, 103, 83]), { headers: { "Content-Type": "audio/ogg", "X-Partes": "3" } }));
    vi.stubGlobal("fetch", fetchFalso);
    const { audio, partes } = await pedirParteAudio("s1", "m1", 2);
    expect(partes).toBe(3);
    expect(audio.size).toBe(4);
    const [url, init] = fetchFalso.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/sesiones/s1/mensajes/m1/audio?parte=2");
    expect(init.method).toBe("POST");
  });
});

/** Un `<audio>` falso que termina cuando se le dice. */
function sonidoFalso() {
  const sonando: { url: string; terminar: () => void; fallar: (e: unknown) => void }[] = [];
  const sonido: Sonido & { parados: number } = {
    parados: 0,
    sonar: (url) =>
      new Promise<void>((resolve, reject) => {
        sonando.push({ url, terminar: resolve, fallar: reject });
      }),
    parar() {
      this.parados++;
      sonando.splice(0).forEach((s) => s.terminar());
    },
  };
  return { sonido, sonando };
}

const esperar = () => new Promise((r) => setTimeout(r, 0));

describe("reproductor: uno a la vez, por partes", () => {
  const urls = () => {
    let n = 0;
    const revocadas: string[] = [];
    return { crear: () => `blob:${++n}`, revocar: (u: string) => void revocadas.push(u), revocadas };
  };

  it("lee todas las partes en orden, pidiendo la siguiente mientras suena, y revoca las URL", async () => {
    const pedidas: string[] = [];
    const pedir = vi.fn(async (id: string, parte: number) => {
      pedidas.push(`${id}:${parte}`);
      return { audio: new Blob([String(parte)]), partes: 2 };
    });
    const { sonido, sonando } = sonidoFalso();
    const u = urls();
    const r = new ReproductorVoz(pedir, sonido, u);
    const estados: string[] = [];
    r.suscribir(() => estados.push(`${r.estado.fase}:${r.estado.mensajeId}`));

    const fin = r.reproducir("m1");
    await esperar();
    expect(r.estado).toEqual({ mensajeId: "m1", fase: "sonando", error: null });
    expect(pedidas).toEqual(["m1:0", "m1:1"]);
    sonando.shift()?.terminar();
    await esperar();
    sonando.shift()?.terminar();
    await fin;
    expect(r.estado).toEqual({ mensajeId: null, fase: "inactivo", error: null });
    expect(u.revocadas).toEqual(["blob:1", "blob:2"]);
    expect(estados).toContain("cargando:m1");
  });

  it("pedir otro mensaje corta el anterior; alternar el que suena lo para", async () => {
    const pedir = vi.fn(async () => ({ audio: new Blob(["x"]), partes: 1 }));
    const { sonido } = sonidoFalso();
    const r = new ReproductorVoz(pedir, sonido, urls());
    void r.reproducir("m1");
    await esperar();
    void r.reproducir("m2");
    await esperar();
    expect(r.estado.mensajeId).toBe("m2");
    expect(sonido.parados).toBeGreaterThanOrEqual(1);
    await r.alternar("m2");
    expect(r.estado).toEqual({ mensajeId: null, fase: "inactivo", error: null });
  });

  it("un error de la API o del navegador se enseña con un mensaje claro", async () => {
    const r = new ReproductorVoz(
      async () => {
        throw new ErrorApi({ estado: 429, codigo: "cuota_voz_agotada", mensaje: "Has llegado al máximo." });
      },
      sonidoFalso().sonido,
      urls(),
    );
    await r.reproducir("m1");
    expect(r.estado).toEqual({ mensajeId: null, fase: "inactivo", error: "Has llegado al máximo." });
    r.limpiarError();
    expect(r.estado.error).toBeNull();

    const { sonido, sonando } = sonidoFalso();
    const r2 = new ReproductorVoz(async () => ({ audio: new Blob(["x"]), partes: 1 }), sonido, urls());
    const fin = r2.reproducir("m1");
    await esperar();
    sonando[0]?.fallar(new DOMException("autoplay", "NotAllowedError"));
    await fin;
    expect(r2.estado.error).toBe(MENSAJE_SIN_REPRODUCIR);
  });
});
