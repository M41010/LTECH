/**
 * Voz con PostgreSQL real, el proveedor de IA falso y un servicio de voz falso (servidor HTTP local, sin modelos):
 * capacidades, audio → texto → mensaje por voz → análisis con pronunciación y evaluación con expresión oral, lectura en
 * voz alta por partes, errores, límites y dueño. Solo corren si TEST_DATABASE_URL está definida.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";
import type { Analisis, Evaluacion, Mensaje, Perfil, Sesion, Transcripcion } from "@nucleo/tipos";
import { CIFRADAS, iniciarCifrado } from "./cifrado.js";
import { migrar, type Pool } from "./db.js";
import { crearProveedorFalso } from "./ia/falso.js";
import type { PeticionEstructurada, ProveedorIA } from "./ia/proveedor.js";
import { cookieDe, levantar, ORIGEN, poolPruebas, SIN_BD, type Servidor, vaciarBaseDatos } from "./pruebas/bd.js";
import { levantarVozFalsa, OGG_FALSO, type ServidorVozFalso, WAV_FALSO } from "./pruebas/voz.js";
import { cargarSemillas } from "./semillas.js";
import { crearServicioVoz } from "./voz/servicio.js";

process.env.LTECH_SIN_REGISTRO = "1";

/** Proveedor falso que apunta los prompts estructurados y puede forzar una expresión oral en la evaluación. */
function proveedorEspia() {
  const falso = crearProveedorFalso();
  const estado = { prompts: [] as string[], forzarExpresionOral: false };
  const ia: ProveedorIA = {
    nombre: "espia",
    conversar: (peticion) => falso.conversar(peticion),
    async generarEstructurado<T>(peticion: PeticionEstructurada<T>) {
      estado.prompts.push(peticion.prompt);
      const resultado = await falso.generarEstructurado(peticion);
      const datos = resultado.datos as { niveles?: Record<string, unknown> };
      if (estado.forzarExpresionOral && datos.niveles) datos.niveles.expresion_oral = "C1";
      return resultado;
    },
  };
  return { ia, estado };
}

const AUDIO = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(300, 1)]);
const MAX_BYTES = 4096;

describe("voz: transcripción, mensajes por voz, análisis y lectura en voz alta", { skip: SIN_BD }, () => {
  let pool: Pool;
  let api: Servidor;
  let falsa: ServidorVozFalso;
  const espia = proveedorEspia();
  let lucia = "";
  let otra = "";
  let perfil: Perfil;
  let evaluacion: Sesion;

  const json = async <T>(r: Response, estado = 200): Promise<T> => {
    const cuerpo = (await r.json()) as T;
    assert.equal(r.status, estado, JSON.stringify(cuerpo));
    return cuerpo;
  };
  const codigo = async (r: Response) => ((await r.json()) as { error: { codigo: string } }).error.codigo;
  const pedir = (ruta: string, opciones: { metodo?: string; cuerpo?: unknown; cookie?: string; origen?: string | null } = {}) =>
    api.pedir(ruta, { cookie: lucia, ...opciones });

  /** Sube audio crudo, como la web. */
  type OpcionesAudio = { audio?: Buffer; tipo?: string; cookie?: string; origen?: string | null };
  const transcribir = (sesionId: string, { audio = AUDIO, tipo = "audio/webm;codecs=opus", cookie = lucia, origen = ORIGEN }: OpcionesAudio = {}) =>
    fetch(`${api.url}/api/sesiones/${sesionId}/transcripcion`, {
      method: "POST",
      headers: { "content-type": tipo, cookie, ...(origen ? { origin: origen } : {}) },
      body: new Uint8Array(audio),
    });
  const leer = (sesionId: string, mensajeId: string, parte?: number, cookie = lucia, formato?: string) => {
    const consulta = new URLSearchParams({ ...(parte === undefined ? {} : { parte: String(parte) }), ...(formato ? { formato } : {}) }).toString();
    return pedir(`/api/sesiones/${sesionId}/mensajes/${mensajeId}/audio${consulta ? `?${consulta}` : ""}`, { metodo: "POST", cookie });
  };
  const enviar = async (sesionId: string, cuerpo: Record<string, unknown>) => {
    const r = await pedir(`/api/sesiones/${sesionId}/mensajes`, { metodo: "POST", cuerpo });
    assert.equal(r.status, 200);
    const texto = await r.text();
    const fin = /event: fin\ndata: (.*)\n/.exec(texto)?.[1];
    assert.ok(fin, texto);
    return JSON.parse(fin) as { mensajeUsuario: Mensaje; mensajeTutor: Mensaje };
  };
  const finalizar = (sesionId: string) => pedir(`/api/sesiones/${sesionId}/finalizar`, { metodo: "POST" });
  const llamadasVoz = (ruta: string) => falsa.peticiones.filter((p) => p.ruta === ruta).length;

  before(async () => {
    iniciarCifrado(Buffer.alloc(32, 9));
    pool = poolPruebas();
    await vaciarBaseDatos(pool);
    await migrar(pool);
    await cargarSemillas(pool);
    falsa = await levantarVozFalsa();
    api = await levantar({
      pool,
      origenesPermitidos: [ORIGEN],
      registroAbierto: true,
      ia: espia.ia,
      voz: crearServicioVoz(falsa.url, { msCacheBien: 0, msCacheMal: 0 }),
      limitesVoz: { llamadasDiarias: 40 },
      maxBytesAudio: MAX_BYTES,
    });
    const registrar = async (correo: string) =>
      cookieDe(await api.pedir("/api/auth/registro", { metodo: "POST", cuerpo: { correo, nombre: "Lucía", contrasena: "caballo-correcto-pila-grapa" } }));
    lucia = await registrar("lucia@ejemplo.test");
    otra = await registrar("otra@ejemplo.test");
    ({ perfil, sesion: evaluacion } = await json<{ perfil: Perfil; sesion: Sesion }>(await pedir("/api/perfiles", { metodo: "POST", cuerpo: { idioma: "en" } }), 201));
  });
  after(async () => {
    await api.cerrar();
    await falsa.cerrar();
    await pool.end();
  });
  beforeEach(() => {
    falsa.estado.modo = "bien";
    falsa.estado.salud = true;
  });

  it("capacidades: la voz está si el servicio responde; sin sesión, 401", async () => {
    assert.deepEqual(await json(await pedir("/api/capacidades")), { voz: true });
    falsa.estado.salud = false;
    assert.deepEqual(await json(await pedir("/api/capacidades")), { voz: false });
    assert.equal((await api.pedir("/api/capacidades")).status, 401);
  });

  it("transcribe: reenvía el audio con su tipo y el idioma del perfil; devuelve texto, confianza y dudosas; no guarda nada", async () => {
    const antes = falsa.peticiones.length;
    const r = await json<Transcripcion>(await transcribir(evaluacion.id));
    assert.deepEqual(r, { texto: "I'd like a coffee please", confianzaMedia: 0.76, palabrasDudosas: [{ palabra: "coffee", confianza: 0.32 }] });
    assert.deepEqual(falsa.peticiones.slice(antes), [{ metodo: "POST", ruta: "/transcribir", idioma: "en", tipo: "audio/webm", bytes: AUDIO.length }]);
    const { rows } = await pool.query("SELECT 1 FROM mensajes_sesion WHERE sesion_id = $1 AND rol = 'usuario'", [evaluacion.id]);
    assert.equal(rows.length, 0, "transcribir no crea mensajes");
    const { rows: [uso] } = await pool.query<{ llamadas: number }>("SELECT llamadas FROM uso_voz");
    assert.equal(uso?.llamadas, 1, "cuenta en la cuota de voz");
  });

  it("rechaza sin llegar al servicio: tipo, vacío, demasiado grande, sin Origin, sin sesión, sesión ajena o inexistente", async () => {
    const antes = llamadasVoz("/transcribir");
    const casos: [Promise<Response>, number, string][] = [
      [transcribir(evaluacion.id, { tipo: "text/plain" }), 415, "audio_invalido"],
      [transcribir(evaluacion.id, { tipo: "video/webm" }), 415, "audio_invalido"],
      [transcribir(evaluacion.id, { audio: Buffer.alloc(0) }), 400, "audio_invalido"],
      [transcribir(evaluacion.id, { audio: Buffer.alloc(MAX_BYTES + 1) }), 413, "audio_demasiado_grande"],
      [transcribir(evaluacion.id, { origen: null }), 403, "origen_no_permitido"],
      [transcribir(evaluacion.id, { origen: "https://malo.test" }), 403, "origen_no_permitido"],
      [transcribir(evaluacion.id, { cookie: "" }), 401, "sin_sesion"],
      [transcribir(evaluacion.id, { cookie: otra }), 404, "no_encontrado"],
      [transcribir(randomUUID()), 404, "no_encontrado"],
      [transcribir("no-es-un-uuid"), 404, "no_encontrado"],
    ];
    for (const [peticion, estado, esperado] of casos) {
      const r = await peticion;
      assert.equal(r.status, estado, esperado);
      assert.equal(await codigo(r), esperado);
    }
    assert.equal(llamadasVoz("/transcribir"), antes);
  });

  it("traduce los errores del servicio (ocupado, demasiado largo, caído) a los de la API", async () => {
    const casos: [ServidorVozFalso["estado"]["modo"], number, string][] = [
      ["ocupada", 503, "voz_ocupada"],
      [{ estado: 413, codigo: "audio_demasiado_largo" }, 413, "audio_demasiado_largo"],
      [{ estado: 415, codigo: "audio_no_valido" }, 415, "audio_invalido"],
      ["caida", 502, "voz_no_disponible"],
    ];
    for (const [modo, estado, esperado] of casos) {
      falsa.estado.modo = modo;
      const r = await transcribir(evaluacion.id);
      assert.equal(r.status, estado, esperado);
      assert.equal(await codigo(r), esperado);
    }
  });

  it("un mensaje por voz se guarda con su origen y solo las dudosas que siguen en el texto, cifradas", async () => {
    const { mensajeUsuario } = await enviar(evaluacion.id, {
      contenido: "I'd like a coffee please, thanks",
      origen: "voz",
      palabrasDudosas: [{ palabra: "coffee", confianza: 0.32 }, { palabra: "tea", confianza: 0.2 }],
    });
    assert.equal(mensajeUsuario.origen, "voz");
    const { rows } = await pool.query<{ origen: string; palabras_dudosas: string }>(
      "SELECT origen, palabras_dudosas FROM mensajes_sesion WHERE id = $1",
      [mensajeUsuario.id],
    );
    assert.equal(rows[0]?.origen, "voz");
    assert.match(rows[0]?.palabras_dudosas ?? "", /^v2:/);
    assert.ok(!(rows[0]?.palabras_dudosas ?? "").includes("coffee"));
    assert.deepEqual(JSON.parse(CIFRADAS.palabrasDudosas.descifrar(mensajeUsuario.id, rows[0]?.palabras_dudosas ?? "")), [
      { palabra: "coffee", confianza: 0.32 },
    ]);

    const escrito = await enviar(evaluacion.id, { contenido: "And now I write this one" });
    assert.equal(escrito.mensajeUsuario.origen, "texto");
    assert.equal(escrito.mensajeTutor.origen, "texto");

    const malo = await pedir(`/api/sesiones/${evaluacion.id}/mensajes`, { metodo: "POST", cuerpo: { contenido: "x", origen: "telepatia" } });
    assert.equal(malo.status, 400);
  });

  it("la evaluación con voz ve las intervenciones por voz y estima la expresión oral", async () => {
    espia.estado.prompts.length = 0;
    const { evaluacion: resultado } = await json<{ evaluacion: Evaluacion }>(await finalizar(evaluacion.id));
    const prompt = espia.estado.prompts[0] ?? "";
    assert.match(prompt, /1 de 2 intervenciones del alumno fueron por voz/);
    assert.match(prompt, /Alumno \(por voz, n\.º 1\): I'd like a coffee please, thanks/);
    assert.match(prompt, /<pronunciacion_dudosa>\n- Intervención por voz n\.º 1: «coffee» \(32 %\)\n<\/pronunciacion_dudosa>/);
    assert.equal(resultado.niveles.expresion_oral, "B1");
    assert.equal(resultado.niveles.comprension_oral, null);
    const { perfil: actualizado } = await json<{ perfil: Perfil }>(await pedir(`/api/perfiles/${perfil.id}`));
    assert.equal(actualizado.niveles.expresion_oral, "B1");
  });

  it("una conversación con voz: análisis con notas de pronunciación; el detalle trae el origen", async () => {
    const { sesion } = await json<{ sesion: Sesion }>(await pedir("/api/sesiones", { metodo: "POST", cuerpo: { perfilId: perfil.id, tipo: "conversacion" } }), 201);
    const { texto, palabrasDudosas } = await json<Transcripcion>(await transcribir(sesion.id));
    await enviar(sesion.id, { contenido: texto, origen: "voz", palabrasDudosas });
    const { analisis } = await json<{ analisis: Analisis }>(await finalizar(sesion.id));
    assert.deepEqual(analisis.pronunciacion, ["Puede que «coffee» no se entendiera del todo bien: repítela despacio un par de veces."]);
    const detalle = await json<{ mensajes: Mensaje[]; analisis: Analisis }>(await pedir(`/api/sesiones/${sesion.id}`));
    assert.deepEqual(detalle.mensajes.map((m) => m.origen), ["texto", "voz", "texto"]);
    assert.deepEqual(detalle.analisis.pronunciacion, analisis.pronunciacion);
    // Sesión terminada: ya no se transcribe para ella.
    assert.equal(await codigo(await transcribir(sesion.id)), "sesion_cerrada");
  });

  it("sin voz, la evaluación deja la expresión oral en null aunque el modelo diga otra cosa", async () => {
    const { sesion } = await json<{ sesion: Sesion }>(await pedir("/api/sesiones", { metodo: "POST", cuerpo: { perfilId: perfil.id, tipo: "evaluacion" } }), 201);
    await enviar(sesion.id, { contenido: "I only write today" });
    espia.estado.forzarExpresionOral = true;
    try {
      const { evaluacion: resultado } = await json<{ evaluacion: Evaluacion }>(await finalizar(sesion.id));
      assert.equal(resultado.niveles.expresion_oral, null);
      assert.match(espia.estado.prompts.at(-1) ?? "", /Intervenciones por voz: ninguna: todo fue por escrito\./);
    } finally {
      espia.estado.forzarExpresionOral = false;
    }
  });

  it("lee en voz alta un mensaje del tutor: Ogg, sin marcas, por partes; nada de otros ni de mensajes del alumno", async () => {
    const { sesion, mensajes } = await json<{ sesion: Sesion; mensajes: Mensaje[] }>(
      await pedir("/api/sesiones", { metodo: "POST", cuerpo: { perfilId: perfil.id, tipo: "conversacion" } }),
      201,
    );
    const saludo = mensajes[0] as Mensaje;
    const antes = falsa.peticiones.length;
    const r = await leer(sesion.id, saludo.id);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("content-type"), "audio/ogg");
    assert.equal(r.headers.get("x-partes"), "1");
    assert.equal(r.headers.get("x-recortado"), "0");
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), OGG_FALSO);
    assert.deepEqual(falsa.peticiones.at(-1)?.json, { texto: saludo.contenido, idioma: "en", formato: "ogg" });
    assert.equal(falsa.peticiones.length, antes + 1);

    // En WAV si se pide (la app en iOS no reproduce Ogg); un formato desconocido, 400.
    const wav = await leer(sesion.id, saludo.id, 0, lucia, "wav");
    assert.equal(wav.status, 200);
    assert.equal(wav.headers.get("content-type"), "audio/wav");
    assert.deepEqual(Buffer.from(await wav.arrayBuffer()), WAV_FALSO);
    assert.deepEqual(falsa.peticiones.at(-1)?.json, { texto: saludo.contenido, idioma: "en", formato: "wav" });
    const mp3 = await leer(sesion.id, saludo.id, 0, lucia, "mp3");
    assert.equal(mp3.status, 400);
    assert.equal(await codigo(mp3), "datos_invalidos");

    // Un mensaje largo con Markdown (como una lección): se lee sin marcas ni soluciones, en varias partes.
    const id = randomUUID();
    const largo = ["## Lesson", "", "**Hello** *there*.", ...Array.from({ length: 30 }, (_, i) => `- Sentence number ${i} with some words in it.`), "<details>", "<summary>Soluciones</summary>", "", "SECRET ANSWER", "</details>"].join("\n");
    await pool.query("INSERT INTO mensajes_sesion (id, sesion_id, orden, rol, contenido) VALUES ($1, $2, 99, 'tutor', $3)", [id, sesion.id, CIFRADAS.mensaje.cifrar(id, largo)]);
    const primera = await leer(sesion.id, id, 0);
    const partes = Number(primera.headers.get("x-partes"));
    assert.ok(partes >= 2, `partes: ${partes}`);
    const texto = (falsa.peticiones.at(-1)?.json as { texto: string }).texto;
    assert.match(texto, /^Lesson\. Hello there\. Sentence number 0/);
    assert.ok(!/[*#]|SECRET/.test(texto));
    assert.equal((await leer(sesion.id, id, partes - 1)).status, 200);
    const fuera = await leer(sesion.id, id, partes);
    assert.equal(fuera.status, 400);
    assert.equal(await codigo(fuera), "datos_invalidos");

    // De otra persona, de otra sesión, del alumno o inexistente: 404.
    const { rows: [delAlumno] } = await pool.query<{ id: string }>("SELECT id FROM mensajes_sesion WHERE rol = 'usuario' LIMIT 1");
    for (const r404 of [leer(sesion.id, saludo.id, 0, otra), leer(evaluacion.id, saludo.id), leer(sesion.id, delAlumno?.id ?? ""), leer(sesion.id, randomUUID())]) {
      const respuesta = await r404;
      assert.equal(respuesta.status, 404);
      assert.equal(await codigo(respuesta), "no_encontrado");
    }
    // Cambia datos de uso (cuota): exige Origin.
    assert.equal((await api.pedir(`/api/sesiones/${sesion.id}/mensajes/${saludo.id}/audio`, { metodo: "POST", cookie: lucia, origen: null })).status, 403);
  });

  it("cuota diaria de voz: al llegar, 429 cuota_voz_agotada con Retry-After (y no toca la de la IA)", async () => {
    const { rows: [ia] } = await pool.query<{ llamadas: number }>("SELECT llamadas FROM uso_ia");
    await pool.query("UPDATE uso_voz SET llamadas = 40");
    const { rows: [sesion] } = await pool.query<{ id: string }>("SELECT id FROM sesiones WHERE estado = 'en_curso' LIMIT 1");
    const r = await transcribir(sesion?.id ?? "");
    assert.equal(r.status, 429);
    assert.ok(Number(r.headers.get("retry-after")) > 0);
    assert.equal(await codigo(r), "cuota_voz_agotada");
    const { rows: [iaDespues] } = await pool.query<{ llamadas: number }>("SELECT llamadas FROM uso_ia");
    assert.equal(iaDespues?.llamadas, ia?.llamadas);
  });

  it("sin servicio de voz configurado: capacidades false y 503 voz_no_disponible", async () => {
    const sinVoz = await levantar({ pool, origenesPermitidos: [ORIGEN], ia: espia.ia });
    try {
      const capacidades = await sinVoz.pedir("/api/capacidades", { cookie: lucia });
      assert.deepEqual(await capacidades.json(), { voz: false });
      const { rows: [sesion] } = await pool.query<{ id: string }>("SELECT id FROM sesiones WHERE estado = 'en_curso' LIMIT 1");
      const r = await fetch(`${sinVoz.url}/api/sesiones/${sesion?.id}/transcripcion`, {
        method: "POST",
        headers: { "content-type": "audio/webm", cookie: lucia, origin: ORIGEN },
        body: new Uint8Array(AUDIO),
      });
      assert.equal(r.status, 503);
      assert.equal(await codigo(r), "voz_no_disponible");
    } finally {
      await sinVoz.cerrar();
    }
  });
});
