/**
 * Pruebas de integración del tutor con PostgreSQL real y el proveedor de IA falso (sin red): perfiles,
 * evaluación, sesiones de conversación con streaming SSE, análisis, errores recurrentes y tarjetas, fallos de
 * la IA, aislamiento entre usuarios y cifrado efectivo. Solo corren si TEST_DATABASE_URL está definida.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Analisis, ErrorRegistrado, Evaluacion, Mensaje, Perfil, Sesion } from "@nucleo/tipos";
import { randomUUID } from "node:crypto";
import { CIFRADAS, COLUMNAS_CIFRADAS, iniciarCifrado } from "./cifrado.js";
import { migrar, type Pool } from "./db.js";
import { crearProveedorFalso } from "./ia/falso.js";
import { errorIA, MENSAJES_IA, type PeticionConversacion, type ProveedorIA } from "./ia/proveedor.js";
import { cookieDe, levantar, poolPruebas, SIN_BD, type Servidor, vaciarBaseDatos } from "./pruebas/bd.js";
import { cargarSemillas } from "./semillas.js";
import { MAX_MENSAJES_SESION } from "./servicios/sesiones.js";

process.env.LTECH_SIN_REGISTRO = "1";

/** Proveedor falso con interruptores para simular fallos y lentitud, y que recuerda la última señal. */
function proveedorDePrueba() {
  const rapido = crearProveedorFalso();
  const lento = crearProveedorFalso({ retardoMs: 40 });
  const estado = { fallar: null as null | "conversar" | "estructurado", lento: false, ultimaSeñal: undefined as AbortSignal | undefined };
  const ia: ProveedorIA = {
    nombre: "prueba",
    conversar(peticion: PeticionConversacion) {
      estado.ultimaSeñal = peticion.señal;
      if (estado.fallar === "conversar") {
        // Falla al pedirle el primer trozo, como un proveedor caído.
        return (async function* () {
          await Promise.resolve();
          yield* [];
          throw errorIA("ia_no_disponible", MENSAJES_IA.noDisponible);
        })();
      }
      return (estado.lento ? lento : rapido).conversar(peticion);
    },
    generarEstructurado(peticion) {
      if (estado.fallar === "estructurado") return Promise.reject(errorIA("ia_respuesta_invalida", MENSAJES_IA.invalida));
      return rapido.generarEstructurado(peticion);
    },
  };
  return { ia, estado };
}

type EventoLeido = { evento: string; datos: Record<string, unknown> };

/** Lee una respuesta SSE entera y devuelve sus eventos. */
async function leerSse(respuesta: Response): Promise<EventoLeido[]> {
  const texto = await respuesta.text();
  return texto
    .split("\n\n")
    .filter((bloque) => bloque.trim() && !bloque.startsWith(":"))
    .map((bloque) => {
      const lineas = bloque.split("\n");
      const evento = lineas.find((l) => l.startsWith("event: "))?.slice(7) ?? "message";
      const datos = lineas.find((l) => l.startsWith("data: "))?.slice(6) ?? "{}";
      return { evento, datos: JSON.parse(datos) as Record<string, unknown> };
    });
}

const SECRETO = "Mi proyecto secreto se llama Zanahoria Azul";

describe("API del tutor: perfiles, sesiones, análisis y evaluación", { skip: SIN_BD }, () => {
  let pool: Pool;
  let api: Servidor;
  const prueba = proveedorDePrueba();
  let lucia = "";
  let otra = "";

  const pedir = (ruta: string, opciones: { metodo?: string; cuerpo?: unknown; cookie?: string } = {}) =>
    api.pedir(ruta, { cookie: lucia, ...opciones });
  const json = async <T>(r: Response, estado = 200): Promise<T> => {
    const cuerpo = (await r.json()) as T;
    assert.equal(r.status, estado, JSON.stringify(cuerpo));
    return cuerpo;
  };
  const codigo = async (r: Response) => ((await r.json()) as { error: { codigo: string } }).error.codigo;
  const enviar = (sesionId: string, contenido: string, cookie = lucia) =>
    api.pedir(`/api/sesiones/${sesionId}/mensajes`, { metodo: "POST", cuerpo: { contenido }, cookie });
  const finalizar = (sesionId: string, cookie = lucia) => api.pedir(`/api/sesiones/${sesionId}/finalizar`, { metodo: "POST", cookie });
  const abrir = (perfilId: string, tipo = "conversacion") => pedir("/api/sesiones", { metodo: "POST", cuerpo: { perfilId, tipo } });

  let perfil: Perfil;
  let primeraConversacion: Sesion;

  before(async () => {
    iniciarCifrado(Buffer.alloc(32, 7));
    pool = poolPruebas();
    await vaciarBaseDatos(pool);
    await migrar(pool);
    await cargarSemillas(pool);
    api = await levantar({ pool, origenesPermitidos: ["http://localhost:3000"], registroAbierto: true, ia: prueba.ia, erroresSesionesParaSuperar: 2 });
    const registrar = async (correo: string, nombre: string) =>
      cookieDe(await api.pedir("/api/auth/registro", { metodo: "POST", cuerpo: { correo, nombre, contrasena: "caballo-correcto-pila-grapa" } }));
    lucia = await registrar("lucia@ejemplo.test", "Lucía");
    otra = await registrar("otra@ejemplo.test", "Otra");
  });
  after(async () => {
    await api.cerrar();
    await pool.end();
  });

  it("POST /api/perfiles crea el perfil, su progreso y la evaluación inicial con el saludo", async () => {
    const r = await json<{ perfil: Perfil; sesion: Sesion; mensajes: Mensaje[] }>(await pedir("/api/perfiles", { metodo: "POST", cuerpo: { idioma: "en" } }), 201);
    perfil = r.perfil;
    assert.equal(perfil.idioma, "en");
    assert.equal(perfil.modo, "perfeccionamiento", "el modo por defecto del idioma");
    assert.equal(perfil.evaluacionPendiente, true);
    assert.equal(perfil.nivelGlobal, null);
    assert.equal(r.sesion.tipo, "evaluacion");
    assert.equal(r.sesion.estado, "en_curso");
    assert.equal(r.mensajes.length, 1);
    assert.equal(r.mensajes[0]?.rol, "tutor");
    assert.match(r.mensajes[0]?.contenido ?? "", /^Hi!/);

    const { rows } = await pool.query<{ estado: string; actual: boolean; version_prompt: string; modelo: string }>(
      `SELECT pc.estado, pc.unidad_id = p.unidad_actual_id AS actual, s.version_prompt, s.modelo
       FROM progreso_curriculo pc JOIN perfiles_idioma p ON p.id = pc.perfil_id JOIN sesiones s ON s.perfil_id = p.id`,
    );
    assert.deepEqual(rows, [{ estado: "en_curso", actual: true, version_prompt: "evaluacion/v2", modelo: "falso" }]);

    assert.equal(await codigo(await pedir("/api/perfiles", { metodo: "POST", cuerpo: { idioma: "en" } })), "perfil_existente");
    const malo = await pedir("/api/perfiles", { metodo: "POST", cuerpo: { idioma: "xx", modo: "rapido" } });
    assert.equal(malo.status, 400);
    const campos = ((await malo.json()) as { error: { campos: Record<string, string> } }).error.campos;
    assert.deepEqual(Object.keys(campos).sort(), ["modo"], "el modo se valida antes de buscar el idioma");
    const sinIdioma = await pedir("/api/perfiles", { metodo: "POST", cuerpo: { idioma: "xx" } });
    assert.equal(sinIdioma.status, 400);
  });

  it("POST /api/sesiones devuelve la sesión en curso si ya hay una (200)", async () => {
    const r = await json<{ sesion: Sesion; mensajes: Mensaje[] }>(await abrir(perfil.id));
    assert.equal(r.sesion.tipo, "evaluacion");
    assert.equal(r.mensajes.length, 1);
  });

  it("la evaluación: no se finaliza vacía; con respuestas, guarda los niveles del perfil", async () => {
    const { sesion } = await json<{ sesion: Sesion }>(await abrir(perfil.id));
    assert.equal(await codigo(await finalizar(sesion.id)), "sesion_vacia");

    const eventos = await leerSse(await enviar(sesion.id, "I have been working as a security engineer for five years."));
    assert.equal(eventos.at(-1)?.evento, "fin");

    const r = await json<{ sesion: Sesion; evaluacion: Evaluacion }>(await finalizar(sesion.id));
    assert.equal(r.sesion.estado, "analizada");
    assert.equal(r.evaluacion.tipo, "inicial");
    assert.deepEqual(r.evaluacion.niveles, { comprension_oral: null, expresion_oral: null, lectura: "B2", escritura: "B1", gramatica: "B1", vocabulario: "B2" });
    assert.match(r.evaluacion.justificacion, /lectura B2/);

    // Volver a finalizar devuelve lo guardado.
    const otraVez = await json<{ evaluacion: Evaluacion }>(await finalizar(sesion.id));
    assert.equal(otraVez.evaluacion.id, r.evaluacion.id);
    assert.equal((await pool.query("SELECT 1 FROM evaluaciones")).rowCount, 1, "sin duplicar");

    // GET de la sesión devuelve su evaluación (y ningún análisis).
    const detalleSesion = await json<{ analisis: Analisis | null; evaluacion: Evaluacion | null }>(await pedir(`/api/sesiones/${sesion.id}`));
    assert.equal(detalleSesion.analisis, null);
    assert.deepEqual(detalleSesion.evaluacion, r.evaluacion);

    const detalle = await json<{ perfil: Perfil; ultimaSesion: Sesion | null; sesionEnCurso: Sesion | null; vocabularioPendiente: number }>(await pedir(`/api/perfiles/${perfil.id}`));
    assert.equal(detalle.perfil.nivelGlobal, "B1", "mediana hacia abajo de B1, B1, B2, B2");
    assert.equal(detalle.perfil.evaluacionPendiente, false);
    assert.ok(detalle.perfil.fechaUltimaEvaluacion);
    assert.equal(detalle.ultimaSesion?.id, sesion.id);
    assert.equal(detalle.sesionEnCurso, null);
    assert.equal(detalle.vocabularioPendiente, 0);

    const { evaluaciones } = await json<{ evaluaciones: Evaluacion[] }>(await pedir(`/api/perfiles/${perfil.id}/evaluaciones`));
    assert.deepEqual(evaluaciones.map((e) => e.id), [r.evaluacion.id]);
  });

  it("conversación: saludo, mensajes por SSE y análisis con errores y tarjetas", async () => {
    const abierta = await json<{ sesion: Sesion; mensajes: Mensaje[] }>(await abrir(perfil.id), 201);
    primeraConversacion = abierta.sesion;
    assert.equal(abierta.sesion.tipo, "conversacion");
    assert.equal(abierta.mensajes[0]?.orden, 0);
    const { rows: [fila] } = await pool.query<{ version_prompt: string; unidad: boolean }>(
      "SELECT s.version_prompt, s.unidad_id IS NOT NULL AS unidad FROM sesiones s WHERE s.id = $1",
      [abierta.sesion.id],
    );
    assert.deepEqual(fila, { version_prompt: "tutor/v2", unidad: true });

    const r = await enviar(abierta.sesion.id, SECRETO);
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type") ?? "", /^text\/event-stream/);
    assert.equal(r.headers.get("cache-control"), "no-cache, no-transform");
    assert.equal(r.headers.get("x-accel-buffering"), "no");
    const eventos = await leerSse(r);
    const deltas = eventos.filter((e) => e.evento === "delta").map((e) => e.datos.texto as string);
    assert.ok(deltas.length > 1);
    const fin = eventos.at(-1);
    assert.equal(fin?.evento, "fin");
    const { mensajeUsuario, mensajeTutor } = fin?.datos as { mensajeUsuario: Mensaje; mensajeTutor: Mensaje };
    assert.equal(mensajeUsuario.contenido, SECRETO);
    assert.equal(mensajeUsuario.orden, 1);
    assert.equal(mensajeTutor.orden, 2);
    assert.equal(mensajeTutor.contenido, deltas.join(""));

    // Validación del contenido.
    for (const contenido of ["", "   ", "x".repeat(4001)]) {
      const malo = await enviar(abierta.sesion.id, contenido);
      assert.equal(malo.status, 400, JSON.stringify(contenido.slice(0, 5)));
    }
    await leerSse(await enviar(abierta.sesion.id, "x".repeat(4000)));

    const { sesion, analisis } = await json<{ sesion: Sesion; analisis: Analisis }>(await finalizar(abierta.sesion.id));
    assert.equal(sesion.estado, "analizada");
    assert.ok(sesion.finalizadaEn);
    assert.ok((sesion.duracionSegundos ?? -1) >= 0);
    assert.match(sesion.resumen ?? "", /Habéis hablado/);
    assert.ok(sesion.tareaManana);
    assert.deepEqual(analisis.errores.map((e) => [e.clavePatron, e.nuevo]), [["en.tiempo-verbal-accion-continuada", true], ["en.eleccion-de-palabra", true]]);
    assert.deepEqual(analisis.erroresSuperados, []);
    assert.equal(analisis.expresionesNuevas.length, 2);

    const { errores } = await json<{ errores: ErrorRegistrado[] }>(await pedir(`/api/perfiles/${perfil.id}/errores?estado=activo`));
    assert.deepEqual(errores.map((e) => e.vecesVisto), [1, 1]);
    assert.equal(errores.find((e) => e.clavePatron === "en.tiempo-verbal-accion-continuada")?.dicho, "I work here since 2019.", "se lee descifrado");
    const { rows: tarjetas } = await pool.query<{ expresion: string; estado: string; repeticiones: number; vence: Date }>(
      "SELECT expresion, estado, repeticiones, vence FROM tarjetas_vocabulario ORDER BY expresion",
    );
    assert.deepEqual(tarjetas.map((t) => [t.expresion, t.estado, t.repeticiones]), [["to look into", "nueva", 0], ["to roll out", "nueva", 0]]);
    assert.ok(tarjetas.every((t) => t.vence.getTime() <= Date.now()), "tarjetaNueva: vence ya");
    assert.equal((await pool.query("SELECT 1 FROM apariciones_error")).rowCount, 2);

    assert.equal(await codigo(await enviar(abierta.sesion.id, "¿sigues ahí?")), "sesion_cerrada");
  });

  it("una segunda conversación incrementa los contadores sin duplicar tarjetas", async () => {
    const { sesion } = await json<{ sesion: Sesion }>(await abrir(perfil.id), 201);
    await leerSse(await enviar(sesion.id, "I work here since 2019 and I'm actually happy."));
    const { analisis } = await json<{ analisis: Analisis }>(await finalizar(sesion.id));
    assert.ok(analisis.errores.every((e) => !e.nuevo));

    const { errores } = await json<{ errores: ErrorRegistrado[] }>(await pedir(`/api/perfiles/${perfil.id}/errores`));
    assert.deepEqual(errores.map((e) => [e.vecesVisto, e.estado]), [[2, "activo"], [2, "activo"]]);
    assert.equal((await pool.query("SELECT 1 FROM tarjetas_vocabulario")).rowCount, 2);
    assert.equal((await pool.query("SELECT 1 FROM apariciones_error")).rowCount, 4);

    const detalle = await json<{ erroresFrecuentes: ErrorRegistrado[]; vocabularioPendiente: number }>(await pedir(`/api/perfiles/${perfil.id}`));
    assert.equal(detalle.erroresFrecuentes.length, 2);
    assert.equal(detalle.vocabularioPendiente, 2);
    const { sesiones } = await json<{ sesiones: Sesion[] }>(await pedir(`/api/perfiles/${perfil.id}/sesiones`));
    assert.deepEqual(sesiones.map((s) => s.tipo), ["conversacion", "conversacion", "evaluacion"]);
  });

  it("un error activo que no aparece en K sesiones analizadas pasa a superado", async () => {
    // Un error guardado que ya lleva K - 1 = 1 sesión sin aparecer.
    const id = randomUUID();
    await pool.query(
      `INSERT INTO errores (id, perfil_id, categoria_id, clave_patron, dicho, correccion, explicacion, sesiones_sin_aparecer)
       SELECT $1, $2, id, 'en.articulos', $3, $4, $5, 1 FROM categorias_error WHERE clave = 'gramatica' AND idioma_codigo IS NULL`,
      [
        id,
        perfil.id,
        CIFRADAS.errorDicho.cifrar(id, "The security is important."),
        CIFRADAS.errorCorreccion.cifrar(id, "Security is important."),
        CIFRADAS.errorExplicacion.cifrar(id, "Sin artículo con sustantivos abstractos."),
      ],
    );
    const { sesion } = await json<{ sesion: Sesion }>(await abrir(perfil.id), 201);
    await leerSse(await enviar(sesion.id, "Hello"));
    const { analisis } = await json<{ analisis: Analisis }>(await finalizar(sesion.id));
    assert.deepEqual(analisis.erroresSuperados, ["en.articulos"]);
    const { errores } = await json<{ errores: ErrorRegistrado[] }>(await pedir(`/api/perfiles/${perfil.id}/errores?estado=superado`));
    assert.deepEqual(errores.map((e) => e.clavePatron), ["en.articulos"]);
    assert.equal((await pedir(`/api/perfiles/${perfil.id}/errores?estado=raro`)).status, 400);
  });

  it("si la IA falla al finalizar, la sesión queda fallida y se puede reintentar", async () => {
    const { sesion } = await json<{ sesion: Sesion }>(await abrir(perfil.id), 201);
    await leerSse(await enviar(sesion.id, "Hello again"));
    prueba.estado.fallar = "estructurado";
    try {
      const r = await finalizar(sesion.id);
      assert.equal(r.status, 502);
      assert.equal(await codigo(r), "ia_respuesta_invalida");
    } finally {
      prueba.estado.fallar = null;
    }
    const detalle = await json<{ sesion: Sesion; analisis: Analisis | null; evaluacion: Evaluacion | null }>(await pedir(`/api/sesiones/${sesion.id}`));
    assert.equal(detalle.sesion.estado, "fallida");
    assert.equal(detalle.analisis, null);
    assert.equal(detalle.evaluacion, null);
    assert.equal(await codigo(await enviar(sesion.id, "otra")), "sesion_cerrada");

    const r = await json<{ sesion: Sesion; analisis: Analisis }>(await finalizar(sesion.id));
    assert.equal(r.sesion.estado, "analizada");
    const conAnalisis = await json<{ analisis: Analisis | null; mensajes: Mensaje[] }>(await pedir(`/api/sesiones/${sesion.id}`));
    assert.deepEqual(conAnalisis.analisis, r.analisis);
    assert.equal(conAnalisis.mensajes.length, 3);
    // El reintento no duplica nada, y otra llamada devuelve lo guardado.
    assert.deepEqual(await json<{ analisis: Analisis }>(await finalizar(sesion.id)), r);
    assert.equal((await pool.query("SELECT 1 FROM apariciones_error WHERE sesion_id = $1", [sesion.id])).rowCount, 2);
    assert.equal((await pool.query("SELECT 1 FROM analisis_sesion WHERE sesion_id = $1", [sesion.id])).rowCount, 1);
  });

  it("si la IA falla durante el turno: evento error, el mensaje del usuario queda guardado y se puede reenviar", async () => {
    const { sesion } = await json<{ sesion: Sesion }>(await abrir(perfil.id), 201);
    prueba.estado.fallar = "conversar";
    let eventos: EventoLeido[];
    try {
      eventos = await leerSse(await enviar(sesion.id, "first try"));
    } finally {
      prueba.estado.fallar = null;
    }
    assert.deepEqual(eventos.map((e) => e.evento), ["error"]);
    assert.equal(eventos[0]?.datos.codigo, "ia_no_disponible");
    assert.match(String(eventos[0]?.datos.mensaje), /no está disponible/);

    // Reenviar el mismo texto reutiliza el mensaje ya guardado: no se duplica.
    const reenvio = await leerSse(await enviar(sesion.id, "first try"));
    assert.equal(reenvio.at(-1)?.evento, "fin");
    const fin = reenvio.at(-1)?.datos as { mensajeUsuario: Mensaje; mensajeTutor: Mensaje };
    assert.equal(fin.mensajeUsuario.orden, 1);
    assert.equal(fin.mensajeTutor.orden, 2);
    let mensajes = (await json<{ mensajes: Mensaje[] }>(await pedir(`/api/sesiones/${sesion.id}`))).mensajes;
    assert.deepEqual(mensajes.map((m) => [m.orden, m.rol]), [[0, "tutor"], [1, "usuario"], [2, "tutor"]]);

    // Si falla y se escribe otra cosa, quedan los dos mensajes del usuario (la IA los recibe como uno).
    prueba.estado.fallar = "conversar";
    try {
      await leerSse(await enviar(sesion.id, "third try"));
    } finally {
      prueba.estado.fallar = null;
    }
    await leerSse(await enviar(sesion.id, "fourth try"));
    // Con respuesta del tutor, el mismo texto otra vez es un mensaje nuevo.
    await leerSse(await enviar(sesion.id, "fourth try"));
    mensajes = (await json<{ mensajes: Mensaje[] }>(await pedir(`/api/sesiones/${sesion.id}`))).mensajes;
    assert.deepEqual(mensajes.slice(3).map((m) => [m.rol, m.rol === "usuario" ? m.contenido : "…"]), [
      ["usuario", "third try"], ["usuario", "fourth try"], ["tutor", "…"], ["usuario", "fourth try"], ["tutor", "…"],
    ]);
  });

  it("si el cliente se desconecta, se cancela la llamada y no se guarda respuesta; un turno a la vez", async () => {
    const { sesion } = await json<{ sesion: Sesion }>(await abrir(perfil.id));
    prueba.estado.lento = true;
    try {
      const cancelar = new AbortController();
      const respuesta = await api.pedir(`/api/sesiones/${sesion.id}/mensajes`, { metodo: "POST", cuerpo: { contenido: "slow one" }, cookie: lucia, señal: cancelar.signal });
      const lector = respuesta.body?.getReader();
      await lector?.read();
      // Mientras responde, otro turno en la misma sesión espera su vez.
      assert.equal(await codigo(await enviar(sesion.id, "impaciente")), "sesion_ocupada");
      assert.equal(await codigo(await finalizar(sesion.id)), "sesion_ocupada");
      cancelar.abort();
      await lector?.cancel().catch(() => undefined);
      for (let i = 0; i < 50 && !prueba.estado.ultimaSeñal?.aborted; i++) await new Promise((r) => setTimeout(r, 20));
      assert.equal(prueba.estado.ultimaSeñal?.aborted, true, "la llamada a la IA recibe la cancelación");
    } finally {
      prueba.estado.lento = false;
    }
    // La sesión queda libre y sin la respuesta a medias.
    let mensajes: Mensaje[] = [];
    for (let i = 0; i < 50; i++) {
      const r = await enviar(sesion.id, "fast one");
      if (r.status === 200) {
        await leerSse(r);
        mensajes = (await json<{ mensajes: Mensaje[] }>(await pedir(`/api/sesiones/${sesion.id}`))).mensajes;
        break;
      }
      await r.body?.cancel();
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.deepEqual(mensajes.slice(-3).map((m) => [m.rol, m.rol === "usuario" ? m.contenido : "…"]), [["usuario", "slow one"], ["usuario", "fast one"], ["tutor", "…"]]);
  });

  it("limita los mensajes por sesión", async () => {
    const { sesion } = await json<{ sesion: Sesion }>(await abrir(perfil.id));
    const { rows } = await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM mensajes_sesion WHERE sesion_id = $1", [sesion.id]);
    const relleno = MAX_MENSAJES_SESION - (rows[0]?.n ?? 0) - 1;
    const ids = Array.from({ length: relleno }, () => randomUUID());
    await pool.query(
      `INSERT INTO mensajes_sesion (id, sesion_id, orden, rol, contenido)
       SELECT f.id, $1, 1000 + f.g, CASE WHEN f.g % 2 = 0 THEN 'usuario' ELSE 'tutor' END, f.contenido
       FROM unnest($2::uuid[], $3::text[]) WITH ORDINALITY AS f(id, contenido, g)`,
      [sesion.id, ids, ids.map((id) => CIFRADAS.mensaje.cifrar(id, "relleno"))],
    );
    assert.equal(await codigo(await enviar(sesion.id, "uno más")), "limite_mensajes");
    await pool.query("DELETE FROM mensajes_sesion WHERE sesion_id = $1 AND orden >= 1000", [sesion.id]);
  });

  it("si la IA falla al saludar, no queda ninguna sesión a medias", async () => {
    await pedir(`/api/sesiones/${(await json<{ sesion: Sesion }>(await abrir(perfil.id))).sesion.id}`, { metodo: "DELETE" });
    const antes = (await pool.query("SELECT 1 FROM sesiones")).rowCount;
    prueba.estado.fallar = "conversar";
    try {
      const r = await abrir(perfil.id);
      assert.equal(r.status, 502);
      assert.equal(await codigo(r), "ia_no_disponible");
    } finally {
      prueba.estado.fallar = null;
    }
    assert.equal((await pool.query("SELECT 1 FROM sesiones")).rowCount, antes);
  });

  it("DELETE borra la sesión y lo que salió de ella: apariciones, errores propios y tarjetas sin repasar", async () => {
    const sesionId = primeraConversacion.id;
    // Un error que solo aparece en esta sesión, con un ejemplo que la cita.
    const soloId = randomUUID();
    const aparicionId = randomUUID();
    await pool.query(
      `INSERT INTO errores (id, perfil_id, categoria_id, clave_patron, dicho, correccion, explicacion)
       SELECT $1, $2, id, 'en.solo-en-esta-sesion', $3, $4, $5 FROM categorias_error WHERE clave = 'gramatica' AND idioma_codigo IS NULL`,
      [soloId, perfil.id, CIFRADAS.errorDicho.cifrar(soloId, SECRETO), CIFRADAS.errorCorreccion.cifrar(soloId, "x"), CIFRADAS.errorExplicacion.cifrar(soloId, "x")],
    );
    await pool.query(
      "INSERT INTO apariciones_error (id, error_id, sesion_id, dicho, correccion, gravedad) VALUES ($1, $2, $3, $4, $5, 'menor')",
      [aparicionId, soloId, sesionId, CIFRADAS.aparicionDicho.cifrar(aparicionId, SECRETO), CIFRADAS.aparicionCorreccion.cifrar(aparicionId, "x")],
    );
    // Una de sus tarjetas ya se ha repasado: se queda. La otra no: se borra.
    await pool.query("UPDATE tarjetas_vocabulario SET ultimo_repaso = now(), repeticiones = 1 WHERE expresion = 'to roll out'");
    const { rows: afectados } = await pool.query<{ error_id: string }>(
      "SELECT DISTINCT error_id FROM apariciones_error WHERE sesion_id = $1 AND error_id <> $2",
      [sesionId, soloId],
    );
    assert.equal(afectados.length, 2);

    const r = await pedir(`/api/sesiones/${sesionId}`, { metodo: "DELETE" });
    assert.equal(r.status, 204);
    assert.equal((await pedir(`/api/sesiones/${sesionId}`)).status, 404);
    for (const tabla of ["mensajes_sesion", "analisis_sesion", "apariciones_error", "evaluaciones"]) {
      assert.equal((await pool.query(`SELECT 1 FROM ${tabla} WHERE sesion_id = $1`, [sesionId])).rowCount, 0, tabla);
    }
    assert.equal((await pool.query("SELECT 1 FROM errores WHERE id = $1", [soloId])).rowCount, 0, "el error que solo venía de ella");

    // Los demás errores recalculan sus contadores con lo que queda.
    for (const { error_id: id } of afectados) {
      const { rows: [e] } = await pool.query<{ veces: number; primera: Date; ultima: Date; n: number; min: Date; max: Date }>(
        `SELECT e.veces_visto AS veces, e.primera_vez AS primera, e.ultima_vez AS ultima,
           (SELECT count(*)::int FROM apariciones_error a WHERE a.error_id = e.id) AS n,
           (SELECT min(creada_en) FROM apariciones_error a WHERE a.error_id = e.id) AS min,
           (SELECT max(creada_en) FROM apariciones_error a WHERE a.error_id = e.id) AS max
         FROM errores e WHERE e.id = $1`,
        [id],
      );
      assert.ok(e && e.n > 0);
      assert.equal(e.veces, e.n);
      assert.equal(e.primera.getTime(), e.min.getTime());
      assert.equal(e.ultima.getTime(), e.max.getTime());
    }
    const { errores } = await json<{ errores: ErrorRegistrado[] }>(await pedir(`/api/perfiles/${perfil.id}/errores`));
    assert.ok(!errores.some((e) => e.clavePatron === "en.solo-en-esta-sesion"));
    assert.ok(errores.every((e) => !e.dicho.includes("Zanahoria")));

    const { rows: tarjetas } = await pool.query<{ expresion: string; origen: string | null }>(
      "SELECT expresion, sesion_origen_id AS origen FROM tarjetas_vocabulario ORDER BY expresion",
    );
    assert.deepEqual(tarjetas, [{ expresion: "to roll out", origen: null }]);
    assert.equal((await pedir(`/api/sesiones/${sesionId}`, { metodo: "DELETE" })).status, 404);
  });

  it("aislamiento: otro usuario no ve ni toca nada de Lucía (404)", async () => {
    const { sesiones } = await json<{ sesiones: Sesion[] }>(await pedir(`/api/perfiles/${perfil.id}/sesiones`));
    const sesionId = sesiones[0]?.id ?? "";
    const comoOtra = (ruta: string, metodo = "GET", cuerpo?: unknown) => api.pedir(ruta, { metodo, cuerpo, cookie: otra });

    assert.deepEqual(await json<{ perfiles: Perfil[] }>(await comoOtra("/api/perfiles")), { perfiles: [] });
    for (const ruta of ["", "/sesiones", "/errores", "/evaluaciones"]) {
      const r = await comoOtra(`/api/perfiles/${perfil.id}${ruta}`);
      assert.equal(r.status, 404, ruta);
      assert.equal(await codigo(r), "no_encontrado");
    }
    assert.equal((await comoOtra(`/api/sesiones/${sesionId}`)).status, 404);
    assert.equal((await comoOtra(`/api/sesiones/${sesionId}/mensajes`, "POST", { contenido: "hola" })).status, 404);
    assert.equal((await comoOtra(`/api/sesiones/${sesionId}/finalizar`, "POST")).status, 404);
    assert.equal((await comoOtra(`/api/sesiones/${sesionId}`, "DELETE")).status, 404);
    assert.equal((await comoOtra("/api/sesiones", "POST", { perfilId: perfil.id, tipo: "conversacion" })).status, 404);
    // Un id mal formado también es un 404.
    assert.equal((await comoOtra("/api/sesiones/no-es-un-uuid")).status, 404);
    // Sin sesión, 401.
    assert.equal((await api.pedir(`/api/perfiles/${perfil.id}`)).status, 401);
    // Y lo de Lucía sigue ahí.
    assert.equal((await pedir(`/api/sesiones/${sesionId}`)).status, 200);
  });

  it("cifrado efectivo: el texto de las sesiones no aparece en claro en la base de datos", async () => {
    const tablas = ["mensajes_sesion", "sesiones", "analisis_sesion", "errores", "apariciones_error", "evaluaciones", "tarjetas_vocabulario"];
    const volcado: string[] = [];
    for (const tabla of tablas) {
      const { rows } = await pool.query<{ fila: string }>(`SELECT t::text AS fila FROM ${tabla} t`);
      assert.ok(rows.length > 0, `${tabla} tiene filas`);
      volcado.push(...rows.map((r) => r.fila));
    }
    const texto = volcado.join("\n");
    for (const claro of [
      SECRETO, "Zanahoria", "I work here since 2019", "I've been working here", "Habéis hablado", "Escribe cinco frases",
      "Entiende sin problema", "Hi! Great to see you", "tutor personal de",
      // Explicaciones de los errores y ejemplos de las tarjetas (ADR 0003, nota de la revisión de seguridad).
      "empezó en el pasado", "se parece a la española", "rolling out the new version", "look into the incident",
    ]) {
      assert.ok(!texto.includes(claro), `«${claro}» aparece en claro`);
    }
    // Y sí está cifrado con el formato v2 (con AAD) en todas las columnas cifradas.
    for (const columna of COLUMNAS_CIFRADAS) {
      const { rows } = await pool.query<{ valor: string }>(
        `SELECT ${columna.columna} AS valor FROM ${columna.tabla} WHERE ${columna.columna} IS NOT NULL`,
      );
      for (const { valor } of rows) assert.match(valor, /^v2:/, `${columna.tabla}.${columna.columna}`);
    }
    // Las expresiones y traducciones de las tarjetas van en claro a propósito (índice único y repaso; ADR 0003).
    assert.ok(texto.includes("to roll out"));
  });

  it("un valor cifrado copiado a otra fila no se descifra: 500 sin datos, no el texto de otra fila", async () => {
    const { sesiones } = await json<{ sesiones: Sesion[] }>(await pedir(`/api/perfiles/${perfil.id}/sesiones`));
    const sesionId = sesiones.find((s) => s.estado === "analizada" && s.tipo === "conversacion")?.id ?? "";
    const { rows } = await pool.query<{ id: string; contenido: string }>(
      "SELECT id, contenido FROM mensajes_sesion WHERE sesion_id = $1 ORDER BY orden LIMIT 2",
      [sesionId],
    );
    const [primero, segundo] = rows;
    assert.ok(primero && segundo);
    try {
      await pool.query("UPDATE mensajes_sesion SET contenido = $2 WHERE id = $1", [segundo.id, primero.contenido]);
      const r = await pedir(`/api/sesiones/${sesionId}`);
      assert.equal(r.status, 500);
      assert.equal(await codigo(r), "error_interno");
    } finally {
      await pool.query("UPDATE mensajes_sesion SET contenido = $2 WHERE id = $1", [segundo.id, segundo.contenido]);
    }
    assert.equal((await pedir(`/api/sesiones/${sesionId}`)).status, 200);
  });

  it("DELETE de una evaluación devuelve el perfil a la evaluación anterior, o a sin evaluar", async () => {
    const nivelesDe = async () => (await json<{ perfil: Perfil }>(await pedir(`/api/perfiles/${perfil.id}`))).perfil;
    const { evaluaciones: [inicial] } = await json<{ evaluaciones: Evaluacion[] }>(await pedir(`/api/perfiles/${perfil.id}/evaluaciones`));
    assert.ok(inicial);
    // La inicial, con otros niveles para distinguirla de la reevaluación (el proveedor falso da siempre los mismos).
    const anteriores = { comprension_oral: null, expresion_oral: null, lectura: "A2", escritura: "A2", gramatica: "A2", vocabulario: "A2" };
    await pool.query("UPDATE evaluaciones SET niveles = $2 WHERE id = $1", [inicial.id, JSON.stringify(anteriores)]);

    const { sesion } = await json<{ sesion: Sesion }>(await abrir(perfil.id, "evaluacion"), 201);
    await leerSse(await enviar(sesion.id, "I think I have improved a lot."));
    const { evaluacion } = await json<{ evaluacion: Evaluacion }>(await finalizar(sesion.id));
    assert.equal(evaluacion.tipo, "reevaluacion");
    assert.equal((await nivelesDe()).niveles.lectura, "C1", "los niveles de la reevaluación pasan al perfil");

    assert.equal((await pedir(`/api/sesiones/${sesion.id}`, { metodo: "DELETE" })).status, 204);
    assert.equal((await pool.query("SELECT 1 FROM evaluaciones WHERE id = $1", [evaluacion.id])).rowCount, 0);
    const tras = await nivelesDe();
    assert.deepEqual(tras.niveles, anteriores);
    assert.equal(tras.fechaUltimaEvaluacion, inicial.creadaEn);
    assert.equal(tras.evaluacionPendiente, false);

    // Sin ninguna evaluación, el perfil vuelve a «sin evaluar» y pide la inicial.
    const { rows: [conInicial] } = await pool.query<{ sesion_id: string }>("SELECT sesion_id FROM evaluaciones WHERE id = $1", [inicial.id]);
    assert.equal((await pedir(`/api/sesiones/${conInicial?.sesion_id}`, { metodo: "DELETE" })).status, 204);
    const vacio = await nivelesDe();
    assert.equal(vacio.nivelGlobal, null);
    assert.ok(Object.values(vacio.niveles).every((n) => n === null));
    assert.equal(vacio.fechaUltimaEvaluacion, null);
    assert.equal(vacio.evaluacionPendiente, true);
  });
});
