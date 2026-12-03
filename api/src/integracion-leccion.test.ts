/**
 * Pruebas de integración de la lección del día y del currículo (ADR 0012) con PostgreSQL real y el proveedor de IA
 * falso: recomendación de la sesión de hoy, lección como primer mensaje (cifrada), práctica, análisis con el
 * veredicto de la unidad, avance del currículo, elección de unidad a mano y aislamiento entre usuarios. Solo corren
 * si TEST_DATABASE_URL está definida.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Analisis, Mensaje, Perfil, ResultadoLeccion, Sesion, UnidadCurriculo } from "@nucleo/tipos";
import { iniciarCifrado } from "./cifrado.js";
import { migrar, type Pool } from "./db.js";
import { crearProveedorFalso } from "./ia/falso.js";
import type { ProveedorIA } from "./ia/proveedor.js";
import { cookieDe, levantar, poolPruebas, SIN_BD, type Servidor, vaciarBaseDatos } from "./pruebas/bd.js";
import { cargarSemillas, leerSemillas } from "./semillas.js";

process.env.LTECH_SIN_REGISTRO = "1";

/** Las unidades de un idioma en las semillas, en orden. */
const unidadesDe = (idioma: string) => leerSemillas().idiomas.find((i) => i.codigo === idioma)?.unidades ?? [];
/** Segunda unidad A1 de italiano: la que sigue a la primera lección de un perfil evaluado en A1. */
const SEGUNDA_A1 = unidadesDe("it").filter((u) => u.nivel === "A1")[1]?.clave ?? "";

/**
 * El falso, con un interruptor para que el análisis de la lección diga que no se cumplieron los objetivos y otro para
 * fijar el nivel que da la evaluación (`null`: el del falso, B1).
 */
function proveedorDePrueba() {
  const falso = crearProveedorFalso();
  const estado: { noCumple: boolean; nivel: string | null } = { noCumple: false, nivel: "A1" };
  const ia: ProveedorIA = {
    nombre: "prueba",
    conversar: (peticion) => falso.conversar(peticion),
    async generarEstructurado(peticion) {
      const resultado = await falso.generarEstructurado(peticion);
      const datos = resultado.datos as Record<string, unknown>;
      if (estado.noCumple && "objetivosCumplidos" in datos) {
        return { ...resultado, datos: { ...datos, objetivosCumplidos: false, porQue: "Apenas ha practicado." } as typeof resultado.datos };
      }
      if (estado.nivel !== null && "niveles" in datos && "justificacion" in datos) {
        const niveles = Object.fromEntries(
          Object.entries(datos.niveles as Record<string, string | null>).map(([destreza, n]) => [destreza, n === null ? null : estado.nivel]),
        );
        return { ...resultado, datos: { ...datos, niveles } as typeof resultado.datos };
      }
      return resultado;
    },
  };
  return { ia, estado };
}

type DetallePerfil = { perfil: Perfil; sesionEnCurso: Sesion | null };
type Curriculo = { unidadActualId: string | null; unidades: UnidadCurriculo[] };
type Finalizada = { sesion: Sesion; analisis: Analisis; leccion?: ResultadoLeccion };

describe("lección del día y currículo", { skip: SIN_BD }, () => {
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
  const abrir = (perfilId: string, tipo: string) => pedir("/api/sesiones", { metodo: "POST", cuerpo: { perfilId, tipo } });
  /** Un turno del alumno (SSE); comprueba que termina bien. */
  const contestar = async (sesionId: string, contenido: string) => {
    const r = await pedir(`/api/sesiones/${sesionId}/mensajes`, { metodo: "POST", cuerpo: { contenido } });
    assert.equal(r.status, 200);
    assert.match(await r.text(), /event: fin/);
  };
  const finalizar = (sesionId: string, cookie = lucia) => api.pedir(`/api/sesiones/${sesionId}/finalizar`, { metodo: "POST", cookie });
  const detalle = async (perfilId: string) => json<DetallePerfil>(await pedir(`/api/perfiles/${perfilId}`));
  const curriculo = async (perfilId: string) => json<Curriculo>(await pedir(`/api/perfiles/${perfilId}/curriculo`));
  const unidad = (c: Curriculo, clave: string) => {
    const u = c.unidades.find((x) => x.clave === clave);
    assert.ok(u, clave);
    return u;
  };

  /** Crea el perfil y termina su evaluación inicial. */
  const perfilEvaluado = async (idioma: string, cookie = lucia): Promise<Perfil> => {
    const { perfil, sesion } = await json<{ perfil: Perfil; sesion: Sesion }>(
      await api.pedir("/api/perfiles", { metodo: "POST", cuerpo: { idioma }, cookie }),
      201,
    );
    assert.equal(perfil.sesionRecomendada.tipo, "evaluacion", "lo primero es la evaluación");
    const r = await api.pedir(`/api/sesiones/${sesion.id}/mensajes`, { metodo: "POST", cuerpo: { contenido: "Ciao" }, cookie });
    await r.text();
    await json(await finalizar(sesion.id, cookie));
    return perfil;
  };

  let italiano: Perfil;
  let primeraLeccion: Sesion;

  before(async () => {
    iniciarCifrado(Buffer.alloc(32, 9));
    pool = poolPruebas();
    await vaciarBaseDatos(pool);
    await migrar(pool);
    await cargarSemillas(pool);
    api = await levantar({ pool, origenesPermitidos: ["http://localhost:3000"], registroAbierto: true, ia: prueba.ia });
    const registrar = async (correo: string, nombre: string) =>
      cookieDe(await api.pedir("/api/auth/registro", { metodo: "POST", cuerpo: { correo, nombre, contrasena: "caballo-correcto-pila-grapa" } }));
    lucia = await registrar("lucia@ejemplo.test", "Lucía");
    otra = await registrar("otra@ejemplo.test", "Otra");
    italiano = await perfilEvaluado("it");
  });
  after(async () => {
    await api.cerrar();
    await pool.end();
  });

  it("desde cero, tras la evaluación, la sesión de hoy es la lección de la unidad actual", async () => {
    const { perfil } = await detalle(italiano.id);
    assert.equal(perfil.unidadActual?.clave, "a1-01-saludos-y-presentaciones");
    assert.equal(perfil.unidadActual?.estado, "en_curso");
    assert.deepEqual(perfil.sesionRecomendada, {
      tipo: "leccion",
      unidad: { id: perfil.unidadActual.id, clave: "a1-01-saludos-y-presentaciones", nivel: "A1", titulo: "Saludos y presentaciones" },
    });
    const enLista = (await json<{ perfiles: Perfil[] }>(await pedir("/api/perfiles"))).perfiles[0];
    assert.deepEqual(enLista?.sesionRecomendada, perfil.sesionRecomendada, "la lista de perfiles trae lo mismo");
  });

  it("GET /api/perfiles/:id/curriculo: todas las unidades en orden, con su estado y objetivos", async () => {
    const c = await curriculo(italiano.id);
    const esperadas = unidadesDe("it");
    assert.deepEqual(c.unidades.map((u) => [u.clave, u.nivel]), esperadas.map((u) => [u.clave, u.nivel]));
    assert.deepEqual(c.unidades.map((u) => u.orden), esperadas.map((_, i) => i + 1));
    assert.deepEqual([...new Set(c.unidades.map((u) => u.nivel))], ["A1", "A2", "B1", "B2", "C1"]);
    assert.equal(c.unidadActualId, c.unidades[0]?.id);
    assert.deepEqual(c.unidades.map((u) => u.estado), ["en_curso", ...Array<string>(esperadas.length - 1).fill("pendiente")]);
    assert.ok(c.unidades.every((u) => u.objetivos.length > 0));
  });

  it("POST /api/sesiones { tipo: leccion }: la lección es el primer mensaje del tutor, legible y cifrada", async () => {
    const r = await json<{ sesion: Sesion; mensajes: Mensaje[] }>(await abrir(italiano.id, "leccion"), 201);
    primeraLeccion = r.sesion;
    assert.equal(r.sesion.tipo, "leccion");
    assert.equal(r.mensajes.length, 1);
    const leccion = r.mensajes[0]?.contenido ?? "";
    assert.equal(r.mensajes[0]?.rol, "tutor");
    assert.match(leccion, /^## Saludos y presentaciones\n\n\*\*Objetivo:\*\*/);
    assert.match(leccion, /### Ejercicios\n\n1\. /);
    assert.match(leccion, /<details>\n<summary>Soluciones<\/summary>\n\n1\. Io mi chiamo Manuel\./);
    assert.match(leccion, /Ciao, mi chiamo Ana/, "en italiano");

    const { rows } = await pool.query<{ version_prompt: string; version_prompt_leccion: string; unidad: string; modelo: string; contenido: string; sistema: string }>(
      `SELECT s.version_prompt, s.version_prompt_leccion, u.clave AS unidad, s.modelo, m.contenido, s.prompt_sistema AS sistema
       FROM sesiones s JOIN unidades_curriculo u ON u.id = s.unidad_id JOIN mensajes_sesion m ON m.sesion_id = s.id WHERE s.id = $1`,
      [r.sesion.id],
    );
    assert.deepEqual(
      rows.map(({ version_prompt, version_prompt_leccion, unidad, modelo }) => ({ version_prompt, version_prompt_leccion, unidad, modelo })),
      [{ version_prompt: "leccion-practica/v1", version_prompt_leccion: "leccion/v2", unidad: "a1-01-saludos-y-presentaciones", modelo: "falso" }],
    );
    assert.ok(rows[0]?.contenido.startsWith("v2:"), "la lección se guarda cifrada");
    assert.ok(rows[0]?.sistema.startsWith("v2:"));

    // Con la lección abierta, abrir otra cosa devuelve la misma sesión.
    const otraVez = await json<{ sesion: Sesion }>(await abrir(italiano.id, "conversacion"));
    assert.equal(otraVez.sesion.id, r.sesion.id);
    assert.equal((await detalle(italiano.id)).sesionEnCurso?.id, r.sesion.id);
  });

  it("una lección no se finaliza sin practicar, y es solo de su dueño", async () => {
    assert.equal(await codigo(await finalizar(primeraLeccion.id)), "sesion_vacia");
    assert.equal((await api.pedir(`/api/sesiones/${primeraLeccion.id}`, { cookie: otra })).status, 404);
    assert.equal((await finalizar(primeraLeccion.id, otra)).status, 404);
    assert.equal((await api.pedir(`/api/perfiles/${italiano.id}/curriculo`, { cookie: otra })).status, 404);
  });

  it("la práctica sigue como una conversación y, al finalizar, la unidad se completa y pasa la siguiente", async () => {
    await contestar(primeraLeccion.id, "1. Io mi chiamo Lucía. 2. Tu sei italiano?");
    const r = await json<Finalizada>(await finalizar(primeraLeccion.id));
    assert.equal(r.sesion.estado, "analizada");
    assert.ok(r.analisis.resumen.length > 0);
    assert.ok(r.analisis.errores.every((e) => e.clavePatron.startsWith("it.")));
    assert.equal(r.leccion?.objetivosCumplidos, true);
    assert.match(r.leccion?.porQue ?? "", /ejercicios/);
    assert.equal(r.leccion?.unidad?.clave, "a1-01-saludos-y-presentaciones");
    assert.equal(r.leccion?.unidadSiguiente?.clave, SEGUNDA_A1);

    const { perfil } = await detalle(italiano.id);
    assert.equal(perfil.unidadActual?.clave, SEGUNDA_A1);
    assert.equal(perfil.unidadActual?.estado, "en_curso");
    assert.equal(perfil.sesionRecomendada.tipo, "leccion");
    assert.equal(perfil.sesionRecomendada.unidad?.clave, SEGUNDA_A1);
    const c = await curriculo(italiano.id);
    assert.equal(unidad(c, "a1-01-saludos-y-presentaciones").estado, "completada");
    assert.equal(c.unidades.filter((u) => u.estado === "en_curso").length, 1);

    // Las expresiones y los errores salen igual que de una conversación.
    const { rows } = await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM tarjetas_vocabulario WHERE sesion_origen_id = $1", [primeraLeccion.id]);
    assert.equal(rows[0]?.n, 2);
    const { rows: guardado } = await pool.query<{ datos: string; version_prompt: string }>(
      "SELECT datos, version_prompt FROM analisis_sesion WHERE sesion_id = $1",
      [primeraLeccion.id],
    );
    assert.equal(guardado[0]?.version_prompt, "analisis-leccion/v2");
    assert.ok(guardado[0]?.datos.startsWith("v2:"), "el veredicto va cifrado con el análisis");
  });

  it("GET /api/sesiones/:id y un segundo finalizar devuelven el mismo resultado de la lección", async () => {
    const d = await json<{ analisis: Analisis | null; leccion: ResultadoLeccion | null }>(await pedir(`/api/sesiones/${primeraLeccion.id}`));
    assert.ok(d.analisis);
    assert.equal(d.leccion?.unidadSiguiente?.clave, SEGUNDA_A1);
    const otraVez = await json<Finalizada>(await finalizar(primeraLeccion.id));
    assert.deepEqual(otraVez.leccion, d.leccion);
    // Una conversación o una evaluación no traen `leccion`.
    const sesiones = (await json<{ sesiones: Sesion[] }>(await pedir(`/api/perfiles/${italiano.id}/sesiones`))).sesiones;
    const evaluacion = sesiones.find((s) => s.tipo === "evaluacion");
    assert.equal((await json<{ leccion: unknown }>(await pedir(`/api/sesiones/${evaluacion?.id}`))).leccion, null);
  });

  it("si no se cumplen los objetivos, la unidad sigue en curso y se repite", async () => {
    const { sesion } = await json<{ sesion: Sesion }>(await abrir(italiano.id, "leccion"), 201);
    await contestar(sesion.id, "Ciao");
    prueba.estado.noCumple = true;
    try {
      const r = await json<Finalizada>(await finalizar(sesion.id));
      assert.equal(r.leccion?.objetivosCumplidos, false);
      assert.equal(r.leccion?.porQue, "Apenas ha practicado.");
      assert.equal(r.leccion?.unidad?.clave, SEGUNDA_A1);
      assert.equal(r.leccion?.unidadSiguiente?.clave, SEGUNDA_A1, "la misma");
    } finally {
      prueba.estado.noCumple = false;
    }
    const { perfil } = await detalle(italiano.id);
    assert.equal(perfil.unidadActual?.estado, "en_curso");
    assert.equal(perfil.sesionRecomendada.tipo, "leccion");
  });

  it("PUT /api/perfiles/:id/unidad-actual elige otra unidad: una sola en curso", async () => {
    const c = await curriculo(italiano.id);
    const quinta = unidad(c, "a1-05-rutina-diaria-y-hora");
    const r = await json<{ perfil: Perfil }>(await pedir(`/api/perfiles/${italiano.id}/unidad-actual`, { metodo: "PUT", cuerpo: { unidadId: quinta.id } }));
    assert.equal(r.perfil.unidadActual?.clave, quinta.clave);
    assert.equal(r.perfil.sesionRecomendada.unidad?.clave, quinta.clave);
    const despues = await curriculo(italiano.id);
    assert.equal(despues.unidadActualId, quinta.id);
    assert.equal(unidad(despues, SEGUNDA_A1).estado, "pendiente", "la anterior vuelve a pendiente");
    assert.deepEqual(despues.unidades.filter((u) => u.estado === "en_curso").map((u) => u.clave), [quinta.clave]);

    // Volver a una completada para repasarla no borra el progreso; la sesión de hoy pasa a ser una conversación.
    const primera = unidad(despues, "a1-01-saludos-y-presentaciones");
    const repaso = await json<{ perfil: Perfil }>(await pedir(`/api/perfiles/${italiano.id}/unidad-actual`, { metodo: "PUT", cuerpo: { unidadId: primera.id } }));
    assert.equal(repaso.perfil.unidadActual?.clave, primera.clave);
    assert.equal(repaso.perfil.unidadActual?.estado, "completada");
    assert.equal(repaso.perfil.sesionRecomendada.tipo, "conversacion");
    assert.equal(unidad(await curriculo(italiano.id), quinta.clave).estado, "pendiente");
    await json(await pedir(`/api/perfiles/${italiano.id}/unidad-actual`, { metodo: "PUT", cuerpo: { unidadId: quinta.id } }));
    assert.equal(unidad(await curriculo(italiano.id), primera.clave).estado, "completada");
  });

  it("PUT /api/perfiles/:id/unidad-actual valida la unidad y el dueño", async () => {
    const { rows } = await pool.query<{ id: string }>("SELECT id FROM unidades_curriculo WHERE idioma_codigo = 'de' LIMIT 1");
    const deOtroIdioma = await pedir(`/api/perfiles/${italiano.id}/unidad-actual`, { metodo: "PUT", cuerpo: { unidadId: rows[0]?.id } });
    assert.equal(deOtroIdioma.status, 400);
    assert.deepEqual(Object.keys(((await deOtroIdioma.json()) as { error: { campos: object } }).error.campos), ["unidadId"]);
    assert.equal((await pedir(`/api/perfiles/${italiano.id}/unidad-actual`, { metodo: "PUT", cuerpo: { unidadId: "no" } })).status, 400);
    const c = await curriculo(italiano.id);
    const ajeno = await api.pedir(`/api/perfiles/${italiano.id}/unidad-actual`, { metodo: "PUT", cuerpo: { unidadId: c.unidades[3]?.id }, cookie: otra });
    assert.equal(ajeno.status, 404);
    assert.equal((await pedir("/api/perfiles/no-es-uuid/unidad-actual", { metodo: "PUT", cuerpo: { unidadId: c.unidades[3]?.id } })).status, 404);
    assert.equal((await curriculo(italiano.id)).unidadActualId, unidad(c, "a1-05-rutina-diaria-y-hora").id, "nada ha cambiado");
  });

  it("si cambia de unidad durante la lección, se completa la de la lección y la actual no se mueve", async () => {
    const c = await curriculo(italiano.id);
    const { sesion } = await json<{ sesion: Sesion }>(await abrir(italiano.id, "leccion"), 201);
    await contestar(sesion.id, "Mi alzo alle sette.");
    const septima = unidad(c, "a1-07-compras-y-precios");
    await json(await pedir(`/api/perfiles/${italiano.id}/unidad-actual`, { metodo: "PUT", cuerpo: { unidadId: septima.id } }));
    const r = await json<Finalizada>(await finalizar(sesion.id));
    assert.equal(r.leccion?.unidad?.clave, "a1-05-rutina-diaria-y-hora");
    assert.equal(r.leccion?.unidadSiguiente?.clave, septima.clave);
    const despues = await curriculo(italiano.id);
    assert.equal(unidad(despues, "a1-05-rutina-diaria-y-hora").estado, "completada");
    assert.equal(despues.unidadActualId, septima.id);
  });

  it("perfeccionamiento: la sesión de hoy es una conversación, pero se puede abrir una lección de la unidad elegida", async () => {
    const ingles = await perfilEvaluado("en");
    const { perfil } = await detalle(ingles.id);
    assert.equal(perfil.modo, "perfeccionamiento");
    assert.deepEqual(perfil.sesionRecomendada, { tipo: "conversacion", unidad: null });
    const c = await curriculo(ingles.id);
    const ciber = unidad(c, "ciberseguridad-auditoria");
    await json(await pedir(`/api/perfiles/${ingles.id}/unidad-actual`, { metodo: "PUT", cuerpo: { unidadId: ciber.id } }));
    const conversacion = await json<{ sesion: Sesion }>(await abrir(ingles.id, "conversacion"), 201);
    const { rows } = await pool.query<{ clave: string }>("SELECT u.clave FROM sesiones s JOIN unidades_curriculo u ON u.id = s.unidad_id WHERE s.id = $1", [conversacion.sesion.id]);
    assert.equal(rows[0]?.clave, "ciberseguridad-auditoria", "la conversación practica la unidad elegida");
    assert.equal((await pedir(`/api/sesiones/${conversacion.sesion.id}`, { metodo: "DELETE" })).status, 204);
    const leccion = await json<{ sesion: Sesion; mensajes: Mensaje[] }>(await abrir(ingles.id, "leccion"), 201);
    assert.equal(leccion.sesion.tipo, "leccion");
    assert.match(leccion.mensajes[0]?.contenido ?? "", /Nice to meet you/);
  });

  it("con la última unidad completada no hay siguiente, y la sesión de hoy pasa a ser una conversación", async () => {
    const frances = await perfilEvaluado("fr");
    await pool.query(
      `INSERT INTO progreso_curriculo (perfil_id, unidad_id, estado)
       SELECT $1, u.id, 'completada' FROM unidades_curriculo u
       WHERE u.idioma_codigo = 'fr' AND u.id <> (SELECT unidad_actual_id FROM perfiles_idioma WHERE id = $1)`,
      [frances.id],
    );
    const { sesion } = await json<{ sesion: Sesion }>(await abrir(frances.id, "leccion"), 201);
    await contestar(sesion.id, "Je m'appelle Lucía.");
    const r = await json<Finalizada>(await finalizar(sesion.id));
    assert.equal(r.leccion?.objetivosCumplidos, true);
    assert.equal(r.leccion?.unidadSiguiente, null);
    const { perfil } = await detalle(frances.id);
    assert.equal(perfil.unidadActual?.estado, "completada", "la actual se queda, completada");
    assert.equal(perfil.sesionRecomendada.tipo, "conversacion");
    assert.ok((await curriculo(frances.id)).unidades.every((u) => u.estado === "completada"));
  });

  it("evaluado en B1, la unidad actual pasa a la primera de B1 sin dar antes la de A1 (ADR 0012)", async () => {
    prueba.estado.nivel = null;
    try {
      const aleman = await perfilEvaluado("de");
      const primeraB1 = unidadesDe("de").find((u) => u.nivel === "B1")?.clave;
      const { perfil } = await detalle(aleman.id);
      assert.equal(perfil.unidadActual?.clave, primeraB1);
      assert.equal(perfil.unidadActual?.estado, "en_curso");
      assert.equal(perfil.sesionRecomendada.unidad?.clave, primeraB1);
      const c = await curriculo(aleman.id);
      assert.deepEqual(c.unidades.filter((u) => u.estado === "en_curso").map((u) => u.clave), [primeraB1], "una sola en curso");
      assert.equal(c.unidades[0]?.estado, "pendiente", "la primera de A1 vuelve a pendiente, sin completarse");

      // Una reevaluación no mueve la unidad actual: el avance lo deciden las lecciones.
      await pool.query("UPDATE perfiles_idioma SET fecha_ultima_evaluacion = now() - interval '60 days' WHERE id = $1", [aleman.id]);
      const { sesion } = await json<{ sesion: Sesion }>(await abrir(aleman.id, "evaluacion"), 201);
      prueba.estado.nivel = "C1";
      await contestar(sesion.id, "Ich arbeite seit Jahren in der IT-Sicherheit.");
      await json(await finalizar(sesion.id));
      assert.equal((await detalle(aleman.id)).perfil.unidadActual?.clave, primeraB1);
    } finally {
      prueba.estado.nivel = "A1";
    }
  });

  it("borrar una lección borra su análisis pero no deshace el progreso del currículo", async () => {
    assert.equal((await pedir(`/api/sesiones/${primeraLeccion.id}`, { metodo: "DELETE" })).status, 204);
    assert.equal((await pedir(`/api/sesiones/${primeraLeccion.id}`)).status, 404);
    assert.equal(unidad(await curriculo(italiano.id), "a1-01-saludos-y-presentaciones").estado, "completada");
  });
});
