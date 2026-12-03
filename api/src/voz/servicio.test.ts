/**
 * Cliente del servicio de voz contra un servidor HTTP falso: respuestas, traducción de errores y caché de `/salud`.
 */
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { ErrorApi } from "../errores.js";
import { levantarVozFalsa, OGG_FALSO, type ServidorVozFalso, TRANSCRIPCION_FALSA, WAV_FALSO } from "../pruebas/voz.js";
import { crearServicioVoz, errorDeServicio } from "./servicio.js";

process.env.LTECH_SIN_REGISTRO = "1";

async function errorDe(promesa: Promise<unknown>): Promise<ErrorApi> {
  try {
    await promesa;
  } catch (error) {
    if (error instanceof ErrorApi) return error;
    throw error;
  }
  throw new Error("No ha fallado");
}

describe("cliente del servicio de voz", () => {
  let falso: ServidorVozFalso;

  before(async () => {
    falso = await levantarVozFalsa();
  });
  after(() => falso.cerrar());
  beforeEach(() => {
    falso.estado.modo = "bien";
    falso.estado.salud = true;
    falso.peticiones.length = 0;
  });

  it("sin VOZ_URL, desactivado: no disponible y 503 voz_no_disponible sin llamar a nada", async () => {
    const voz = crearServicioVoz(undefined);
    assert.equal(voz.activado, false);
    assert.equal(await voz.disponible(), false);
    const e = await errorDe(voz.transcribir(Buffer.from("x"), "audio/webm", "en"));
    assert.equal(`${e.estado} ${e.codigo}`, "503 voz_no_disponible");
    assert.match(e.message, /--profile voz/);
  });

  it("transcribe: manda el audio tal cual con su tipo y el idioma en la consulta", async () => {
    const voz = crearServicioVoz(`${falso.url}/`);
    const r = await voz.transcribir(Buffer.from("audio de prueba"), "audio/webm", "en");
    assert.equal(r.segmentos[0]?.palabras.length, 5);
    assert.deepEqual(falso.peticiones[0], { metodo: "POST", ruta: "/transcribir", idioma: "en", tipo: "audio/webm", bytes: 15 });
  });

  it("sintetiza en Ogg y comprueba que lo que vuelve es audio", async () => {
    const voz = crearServicioVoz(falso.url);
    assert.deepEqual(await voz.sintetizar("Hello there.", "en"), OGG_FALSO);
    assert.deepEqual(falso.peticiones[0]?.json, { texto: "Hello there.", idioma: "en", formato: "ogg" });
  });

  it("sintetiza en WAV si se pide (la app en iOS no reproduce Ogg)", async () => {
    const voz = crearServicioVoz(falso.url);
    assert.deepEqual(await voz.sintetizar("Hello there.", "en", undefined, "wav"), WAV_FALSO);
    assert.deepEqual(falso.peticiones[0]?.json, { texto: "Hello there.", idioma: "en", formato: "wav" });
  });

  it("traduce los errores del servicio a los de la API", async () => {
    const voz = crearServicioVoz(falso.url);
    const casos: [ServidorVozFalso["estado"]["modo"], string][] = [
      ["ocupada", "503 voz_ocupada"],
      [{ estado: 413, codigo: "audio_demasiado_largo" }, "413 audio_demasiado_largo"],
      [{ estado: 413, codigo: "audio_demasiado_grande" }, "413 audio_demasiado_grande"],
      [{ estado: 415, codigo: "audio_no_valido" }, "415 audio_invalido"],
      [{ estado: 400, codigo: "audio_vacio" }, "400 audio_invalido"],
      [{ estado: 400, codigo: "idioma_no_valido" }, "409 voz_no_disponible"],
      [{ estado: 413, codigo: "texto_demasiado_largo" }, "502 voz_no_disponible"],
      ["caida", "502 voz_no_disponible"],
    ];
    for (const [modo, esperado] of casos) {
      falso.estado.modo = modo;
      const e = await errorDe(voz.transcribir(Buffer.from("x"), "audio/ogg", "en"));
      assert.equal(`${e.estado} ${e.codigo}`, esperado, JSON.stringify(modo));
      assert.ok(!/Traceback/.test(e.message), "nunca el mensaje del servicio");
    }
    falso.estado.modo = "ocupada";
    assert.equal((await errorDe(voz.sintetizar("Hi", "en"))).cabeceras?.["Retry-After"], "5");
  });

  it("una respuesta que no cumple el contrato es voz_no_disponible", async () => {
    falso.estado.transcripcion = { texto: 3 } as never;
    try {
      const e = await errorDe(crearServicioVoz(falso.url).transcribir(Buffer.from("x"), "audio/ogg", "en"));
      assert.equal(`${e.estado} ${e.codigo}`, "502 voz_no_disponible");
    } finally {
      falso.estado.transcripcion = TRANSCRIPCION_FALSA;
    }
  });

  it("sin conexión o sin respuesta a tiempo: 502 voz_no_disponible", async () => {
    const e = await errorDe(crearServicioVoz("http://127.0.0.1:9").transcribir(Buffer.from("x"), "audio/ogg", "en"));
    assert.equal(`${e.estado} ${e.codigo}`, "502 voz_no_disponible");
  });

  it("disponible() usa /salud con caché: 30 s si responde, 5 s si no", async () => {
    let ahora = 1_000;
    const voz = crearServicioVoz(falso.url, { ahora: () => ahora });
    const salud = () => falso.peticiones.filter((p) => p.ruta === "/salud").length;
    assert.equal(await voz.disponible(), true);
    falso.estado.salud = false;
    ahora += 29_000;
    assert.equal(await voz.disponible(), true, "aún en caché");
    assert.equal(salud(), 1);
    ahora += 2_000;
    const [a, b] = await Promise.all([voz.disponible(), voz.disponible()]);
    assert.deepEqual([a, b], [false, false]);
    assert.equal(salud(), 2, "dos a la vez comparten la comprobación");
    falso.estado.salud = true;
    ahora += 5_001;
    assert.equal(await voz.disponible(), true, "un fallo dura poco en caché");
  });

  it("errorDeServicio: lo desconocido es voz_no_disponible", () => {
    assert.equal(errorDeServicio(418, "tetera").codigo, "voz_no_disponible");
    assert.equal(errorDeServicio(503, undefined).codigo, "voz_no_disponible");
  });
});
