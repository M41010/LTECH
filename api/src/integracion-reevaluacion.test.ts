/**
 * Pruebas de integración de la reevaluación periódica (ADR 0015) con PostgreSQL real y el proveedor falso: cuándo
 * toca (y que la sesión de hoy pasa a ser la evaluación), posponerla una semana, hacerla antes de tiempo, la
 * comparación con la anterior (por destreza y con el comentario cifrado) y que borrarla devuelve los niveles de antes.
 * Solo corren si TEST_DATABASE_URL está definida.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { PerfilConRacha } from "@nucleo/progreso";
import type { Evaluacion, Niveles, Perfil, Sesion } from "@nucleo/tipos";
import { CIFRADAS, iniciarCifrado } from "./cifrado.js";
import { migrar, type Pool } from "./db.js";
import { cookieDe, levantar, poolPruebas, SIN_BD, type Servidor, vaciarBaseDatos } from "./pruebas/bd.js";
import { cargarSemillas } from "./semillas.js";

process.env.LTECH_SIN_REGISTRO = "1";

const DIA_MS = 86_400_000;
/** Lo que da el proveedor falso en una evaluación inicial y en una reevaluación (`ia/falso.ts`). */
const INICIAL: Niveles = { comprension_oral: null, expresion_oral: null, lectura: "B2", escritura: "B1", gramatica: "B1", vocabulario: "B2" };
const REEVALUADO: Niveles = { ...INICIAL, lectura: "C1", vocabulario: "B1" };

describe("API de la reevaluación periódica", { skip: SIN_BD }, () => {
  let pool: Pool;
  let api: Servidor;
  let lucia = "";
  let otra = "";
  let perfil: Perfil;

  const pedir = (ruta: string, opciones: { metodo?: string; cuerpo?: unknown; cookie?: string; origen?: string | null } = {}) =>
    api.pedir(ruta, { cookie: lucia, ...opciones });
  const json = async <T>(r: Response, estado = 200): Promise<T> => {
    const cuerpo = (await r.json()) as T;
    assert.equal(r.status, estado, JSON.stringify(cuerpo));
    return cuerpo;
  };
  const codigo = async (r: Response) => ((await r.json()) as { error: { codigo: string } }).error.codigo;
  const detalle = async () => (await json<{ perfil: Perfil }>(await pedir(`/api/perfiles/${perfil.id}`))).perfil;
  const posponer = (perfilId = perfil.id, cookie = lucia) => pedir(`/api/perfiles/${perfilId}/reevaluacion/posponer`, { metodo: "POST", cookie });

  /**
   * Abre una evaluación (o sigue la que abrió la creación del perfil: entonces `200`), contesta una vez (sin leer la
   * respuesta en streaming: basta con que acabe) y la finaliza.
   */
  async function evaluar(): Promise<{ sesion: Sesion; evaluacion: Evaluacion }> {
    const abierta = await pedir("/api/sesiones", { metodo: "POST", cuerpo: { perfilId: perfil.id, tipo: "evaluacion" } });
    const { sesion } = await json<{ sesion: Sesion }>(abierta, abierta.status === 200 ? 200 : 201);
    assert.equal(sesion.tipo, "evaluacion");
    await (await pedir(`/api/sesiones/${sesion.id}/mensajes`, { metodo: "POST", cuerpo: { contenido: "I've been reading a lot of news in English." } })).text();
    return json<{ sesion: Sesion; evaluacion: Evaluacion }>(await pedir(`/api/sesiones/${sesion.id}/finalizar`, { metodo: "POST" }));
  }

  /** Lleva todas las evaluaciones del perfil (y su fecha en el perfil) `dias` días atrás. */
  async function atrasar(dias: number): Promise<void> {
    await pool.query("UPDATE evaluaciones SET creada_en = creada_en - make_interval(days => $2) WHERE perfil_id = $1", [perfil.id, dias]);
    await pool.query(
      "UPDATE perfiles_idioma SET fecha_ultima_evaluacion = fecha_ultima_evaluacion - make_interval(days => $2) WHERE id = $1",
      [perfil.id, dias],
    );
  }

  before(async () => {
    iniciarCifrado(Buffer.alloc(32, 9));
    pool = poolPruebas();
    await vaciarBaseDatos(pool);
    await migrar(pool);
    await cargarSemillas(pool);
    api = await levantar({ pool, origenesPermitidos: ["http://localhost:3000"], registroAbierto: true });
    const registrar = async (correo: string, nombre: string) =>
      cookieDe(await api.pedir("/api/auth/registro", { metodo: "POST", cuerpo: { correo, nombre, contrasena: "caballo-correcto-pila-grapa" } }));
    lucia = await registrar("lucia@ejemplo.test", "Lucía");
    otra = await registrar("otra@ejemplo.test", "Otra");
    perfil = (await json<{ perfil: Perfil }>(await pedir("/api/perfiles", { metodo: "POST", cuerpo: { idioma: "it" } }), 201)).perfil;
  });
  after(async () => {
    await api.cerrar();
    await pool.end();
  });

  it("sin evaluación inicial no hay reevaluación ni nada que posponer", async () => {
    assert.equal(perfil.evaluacionPendiente, true);
    assert.equal(perfil.reevaluacionPendiente, false);
    assert.equal(perfil.proximaReevaluacion, null);
    assert.equal(perfil.sesionRecomendada.tipo, "evaluacion");
    const r = await posponer();
    assert.equal(r.status, 409);
    assert.equal(await codigo(r), "evaluacion_pendiente");
  });

  it("tras la inicial, la próxima es a los 30 días; antes no toca y no se puede posponer", async () => {
    const { evaluacion } = await evaluar();
    assert.equal(evaluacion.tipo, "inicial");
    assert.equal(evaluacion.comparacion, null, "la inicial no compara con nada");
    perfil = await detalle();
    assert.equal(perfil.reevaluacionPendiente, false);
    assert.equal(Date.parse(perfil.proximaReevaluacion ?? "") - Date.parse(perfil.fechaUltimaEvaluacion ?? ""), 30 * DIA_MS);
    // Italiano, desde cero: con la unidad en curso, la lección.
    assert.equal(perfil.sesionRecomendada.tipo, "leccion");

    const r = await posponer();
    assert.equal(r.status, 409);
    assert.equal(await codigo(r), "reevaluacion_no_pendiente");
  });

  it("a los 30 días toca: la sesión de hoy pasa a ser la evaluación, en el detalle y en la lista", async () => {
    await atrasar(31);
    perfil = await detalle();
    assert.equal(perfil.reevaluacionPendiente, true);
    assert.deepEqual(perfil.sesionRecomendada, { tipo: "evaluacion", unidad: null });
    const { perfiles } = await json<{ perfiles: PerfilConRacha[] }>(await pedir("/api/perfiles"));
    assert.equal(perfiles[0]?.reevaluacionPendiente, true);
    assert.equal(perfiles[0]?.sesionRecomendada.tipo, "evaluacion");
  });

  it("«Recordármelo en una semana»: deja de tocar 7 días; repetirlo no la aplaza más", async () => {
    const antes = Date.now();
    const { perfil: pospuesto } = await json<{ perfil: Perfil }>(await posponer());
    assert.equal(pospuesto.reevaluacionPendiente, false);
    assert.equal(pospuesto.sesionRecomendada.tipo, "leccion");
    const proxima = Date.parse(pospuesto.proximaReevaluacion ?? "");
    assert.ok(proxima >= antes + 7 * DIA_MS && proxima <= Date.now() + 7 * DIA_MS, "dentro de una semana");

    const { perfil: otraVez } = await json<{ perfil: Perfil }>(await posponer());
    assert.equal(otraVez.proximaReevaluacion, pospuesto.proximaReevaluacion);

    // Pasada la semana, vuelve a tocar.
    await pool.query("UPDATE perfiles_idioma SET reevaluacion_pospuesta_hasta = now() - interval '1 minute' WHERE id = $1", [perfil.id]);
    assert.equal((await detalle()).reevaluacionPendiente, true);
  });

  it("posponer: solo con Origin permitido y solo los perfiles propios", async () => {
    assert.equal((await pedir(`/api/perfiles/${perfil.id}/reevaluacion/posponer`, { metodo: "POST", origen: null })).status, 403);
    const ajeno = await posponer(perfil.id, otra);
    assert.equal(ajeno.status, 404);
    assert.equal(await codigo(ajeno), "no_encontrado");
    assert.equal((await posponer("no-es-un-uuid")).status, 404);
  });

  it("la reevaluación usa los niveles anteriores y guarda la comparación con el comentario cifrado", async () => {
    const { sesion, evaluacion } = await evaluar();
    assert.equal(evaluacion.tipo, "reevaluacion");
    assert.deepEqual(evaluacion.niveles, REEVALUADO);
    const comparacion = evaluacion.comparacion;
    assert.ok(comparacion);
    assert.deepEqual(comparacion.anteriores, INICIAL);
    assert.deepEqual(
      Object.fromEntries(comparacion.destrezas.map((d) => [d.destreza, d.cambio])),
      { comprension_oral: "sin_datos", expresion_oral: "sin_datos", lectura: "sube", escritura: "igual", gramatica: "igual", vocabulario: "baja" },
    );
    assert.deepEqual(comparacion.destrezas.find((d) => d.destreza === "lectura"), { destreza: "lectura", antes: "B2", ahora: "C1", cambio: "sube" });
    assert.deepEqual(comparacion.global, { antes: "B1", ahora: "B1", cambio: "igual" });
    assert.match(comparacion.comentario, /Has avanzado en lectura/);

    // El prompt de la conversación llevaba los niveles anteriores y las pautas de la reevaluación.
    const { rows: [guardada] } = await pool.query<{ prompt_sistema: string; version_prompt: string }>(
      "SELECT prompt_sistema, version_prompt FROM sesiones WHERE id = $1",
      [sesion.id],
    );
    assert.equal(guardada?.version_prompt, "evaluacion/v2");
    const sistema = CIFRADAS.promptSistema.descifrar(sesion.id, guardada?.prompt_sistema ?? "");
    assert.match(sistema, /Tipo de evaluación: reevaluación/);
    assert.match(sistema, /Niveles de la evaluación anterior \(si la hay\): .*Comprensión lectora: B2/);

    // En la base: el comentario cifrado (v2, atado a su fila) y los niveles de partida en claro.
    const { rows: [fila] } = await pool.query<{ comentario_cambios: string; niveles_anteriores: Niveles; version_prompt: string }>(
      "SELECT comentario_cambios, niveles_anteriores, version_prompt FROM evaluaciones WHERE id = $1",
      [evaluacion.id],
    );
    assert.match(fila?.comentario_cambios ?? "", /^v2:/);
    assert.doesNotMatch(fila?.comentario_cambios ?? "", /lectura/);
    assert.deepEqual(fila?.niveles_anteriores, INICIAL);
    assert.equal(fila?.version_prompt, "evaluacion/v3.resultado");

    // El perfil, al día: niveles nuevos, plazo de nuevo a 30 días y sin aplazamiento.
    perfil = await detalle();
    assert.deepEqual(perfil.niveles, REEVALUADO);
    assert.equal(perfil.reevaluacionPendiente, false);
    assert.equal(Date.parse(perfil.proximaReevaluacion ?? "") - Date.parse(perfil.fechaUltimaEvaluacion ?? ""), 30 * DIA_MS);
    const { rows: [pospuesta] } = await pool.query<{ reevaluacion_pospuesta_hasta: Date | null }>(
      "SELECT reevaluacion_pospuesta_hasta FROM perfiles_idioma WHERE id = $1",
      [perfil.id],
    );
    assert.equal(pospuesta?.reevaluacion_pospuesta_hasta, null);

    // La comparación también llega por el detalle de la sesión y por la lista de evaluaciones.
    const { evaluacion: deSesion } = await json<{ evaluacion: Evaluacion }>(await pedir(`/api/sesiones/${sesion.id}`));
    assert.deepEqual(deSesion, evaluacion);
    const { evaluaciones } = await json<{ evaluaciones: Evaluacion[] }>(await pedir(`/api/perfiles/${perfil.id}/evaluaciones`));
    assert.deepEqual(evaluaciones.map((e) => [e.tipo, e.comparacion === null]), [["reevaluacion", false], ["inicial", true]]);

    // El panel de progreso distingue las reevaluaciones.
    const progreso = await json<{ niveles: { tipo: string }[] }>(await pedir(`/api/perfiles/${perfil.id}/progreso`));
    assert.deepEqual(progreso.niveles.map((p) => p.tipo), ["inicial", "reevaluacion"]);
  });

  it("se puede hacer antes de tiempo: compara con la última, y borrarla devuelve los niveles de antes", async () => {
    const anterior = await detalle();
    assert.equal(anterior.reevaluacionPendiente, false);
    const { sesion, evaluacion } = await evaluar();
    assert.equal(evaluacion.tipo, "reevaluacion");
    assert.deepEqual(evaluacion.comparacion?.anteriores, REEVALUADO, "parte de la reevaluación anterior");
    assert.equal(evaluacion.comparacion?.destrezas.find((d) => d.destreza === "lectura")?.cambio, "igual");

    assert.equal((await pedir(`/api/sesiones/${sesion.id}`, { metodo: "DELETE" })).status, 204);
    const tras = await detalle();
    assert.deepEqual(tras.niveles, REEVALUADO);
    assert.equal(tras.fechaUltimaEvaluacion, anterior.fechaUltimaEvaluacion);
    assert.equal(tras.proximaReevaluacion, anterior.proximaReevaluacion);

    // Y borrar la primera reevaluación vuelve a la inicial, que ya tenía más de 30 días: vuelve a tocar.
    const { evaluaciones } = await json<{ evaluaciones: Evaluacion[] }>(await pedir(`/api/perfiles/${perfil.id}/evaluaciones`));
    const { rows: [primera] } = await pool.query<{ sesion_id: string }>("SELECT sesion_id FROM evaluaciones WHERE id = $1", [evaluaciones[0]?.id]);
    assert.equal((await pedir(`/api/sesiones/${primera?.sesion_id}`, { metodo: "DELETE" })).status, 204);
    const inicial = await detalle();
    assert.deepEqual(inicial.niveles, INICIAL);
    assert.equal(inicial.reevaluacionPendiente, true);
    assert.equal(inicial.sesionRecomendada.tipo, "evaluacion");
  });

  it("una reevaluación sin voz no quita los niveles orales del perfil, tampoco al borrar otra posterior", async () => {
    // Como si la inicial se hubiera hecho por voz: expresión oral B2.
    await pool.query(`UPDATE evaluaciones SET niveles = jsonb_set(niveles, '{expresion_oral}', '"B2"') WHERE perfil_id = $1`, [perfil.id]);
    await pool.query("UPDATE perfiles_idioma SET nivel_expresion_oral = 'B2' WHERE id = $1", [perfil.id]);
    const conOral = { ...INICIAL, expresion_oral: "B2" as const };
    assert.deepEqual((await detalle()).niveles, conOral);

    const { sesion: primera, evaluacion } = await evaluar();
    assert.equal(evaluacion.niveles.expresion_oral, null, "la evaluación guarda lo medido");
    assert.deepEqual(evaluacion.comparacion?.destrezas.find((d) => d.destreza === "expresion_oral"), {
      destreza: "expresion_oral",
      antes: "B2",
      ahora: null,
      cambio: "no_evaluada",
    });
    assert.deepEqual((await detalle()).niveles, { ...REEVALUADO, expresion_oral: "B2" }, "el perfil la conserva");

    // Otra encima, y se borra: el perfil sigue con la oral de la inicial.
    const { sesion: segunda, evaluacion: otra } = await evaluar();
    assert.equal(otra.comparacion?.anteriores.expresion_oral, "B2");
    assert.equal((await pedir(`/api/sesiones/${segunda.id}`, { metodo: "DELETE" })).status, 204);
    assert.deepEqual((await detalle()).niveles, { ...REEVALUADO, expresion_oral: "B2" });

    // Y borrando la primera, vuelve a la inicial entera.
    assert.equal((await pedir(`/api/sesiones/${primera.id}`, { metodo: "DELETE" })).status, 204);
    assert.deepEqual((await detalle()).niveles, conOral);
  });

  it("REEVALUACION_DIAS cambia el plazo", async () => {
    const semanal = await levantar({ pool, origenesPermitidos: ["http://localhost:3000"], diasReevaluacion: 7 });
    try {
      await pool.query(
        "UPDATE perfiles_idioma SET fecha_ultima_evaluacion = now() - interval '8 days', reevaluacion_pospuesta_hasta = NULL WHERE id = $1",
        [perfil.id],
      );
      const r = await json<{ perfil: Perfil }>(await semanal.pedir(`/api/perfiles/${perfil.id}`, { cookie: lucia }));
      assert.equal(r.perfil.reevaluacionPendiente, true);
      assert.equal((await detalle()).reevaluacionPendiente, false, "con 30 días aún no tocaría");
    } finally {
      await semanal.cerrar();
    }
  });
});
