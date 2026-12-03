/**
 * Sesiones con el tutor: abrirlas (con el saludo o, en una lección, con la lección del día), guardar los turnos,
 * finalizarlas (análisis, con el veredicto de la unidad en una lección, o evaluación) y borrarlas. Todo el texto personal se guarda cifrado (ADR 0003) y todo se comprueba contra el usuario de la
 * sesión: una sesión ajena es, para quien pregunta, una que no existe (404).
 *
 * Las llamadas a la IA nunca se hacen dentro de una transacción: pueden tardar.
 */
import { randomUUID } from "node:crypto";
import { tarjetaNueva } from "@nucleo/fsrs";
import { nivelesDelHistorial } from "@nucleo/reevaluacion";
import type {
  Analisis,
  EstadoSesion,
  Evaluacion,
  Mensaje,
  Niveles,
  OrigenMensaje,
  PalabraDudosa,
  ResultadoLeccion,
  Sesion,
  TipoSesion,
} from "@nucleo/tipos";
import { CIFRADAS } from "../cifrado.js";
import { enTransaccion, type Pool } from "../db.js";
import {
  mensajesParaIA,
  type MensajeTranscripcion,
  variablesAnalisis,
  variablesAnalisisLeccion,
  variablesEvaluacion,
  variablesLeccion,
  variablesPracticaLeccion,
  variablesResultadoEvaluacion,
  variablesTutor,
} from "../dominio/contexto.js";
import { erroresSuperados, type ErrorGuardado, type OperacionError, prepararDetectados, registrarErrores } from "../dominio/errores.js";
import { formatearLeccion } from "../dominio/leccion.js";
import { contarTurnosVoz, esquemaPalabrasDudosas } from "../dominio/voz.js";
import { ErrorApi } from "../errores.js";
import {
  esquemaAnalisis,
  esquemaLeccion,
  esquemaLeccionGuardada,
  esquemaResultadoEvaluacion,
  esquemaResultadoReevaluacion,
  esquemaSalidaAnalisis,
  esquemaSalidaAnalisisLeccion,
  type LeccionGuardada,
  type ResultadoEvaluacion,
  type SalidaAnalisis,
} from "../ia/esquemas.js";
import { cargarPrompt, PROMPTS, rellenarPrompt } from "../ia/prompts.js";
import type { LimitesIA } from "../ia/limites.js";
import { consumirConversacion, IAAbortada, type ProveedorIA, type ResultadoEstructurado } from "../ia/proveedor.js";
import {
  aEvaluacion,
  aplicarLeccion,
  buscarPerfil,
  categoriasDeIdioma,
  COLUMNAS_EVALUACION,
  type Consultor,
  erroresActivosContexto,
  evaluacionDeSesion,
  type FilaEvaluacion,
  type FilaPerfil,
  idiomaContexto,
  nivelesDe,
  tarjetasPendientes,
  alinearUnidadConNivel,
  tipoEvaluacion,
  unidadContexto,
  unidadesPorId,
} from "./perfiles.js";

/** Mensajes por sesión (de los dos), saludo incluido: unas 100 intervenciones del alumno. */
export const MAX_MENSAJES_SESION = 200;

export type TipoSesionAbrible = TipoSesion;

export type Dependencias = {
  pool: Pool;
  ia: ProveedorIA;
  /** Sesiones analizadas seguidas sin aparecer para dar un error por superado (ADR 0005). */
  erroresSesionesParaSuperar: number;
  /** Concurrencia y cuota diaria de llamadas a la IA por usuario. */
  limitesIA: LimitesIA;
  /** Mensajes de la sesión que se mandan como mucho en cada turno (además del saludo). */
  mensajesContexto: number;
  /** Días entre una evaluación y la reevaluación siguiente (REEVALUACION_DIAS, ADR 0015). */
  diasReevaluacion: number;
};

/** IA_MENSAJES_CONTEXTO por defecto: unos 20 intercambios, de sobra para seguir el hilo. */
export const MENSAJES_CONTEXTO_POR_DEFECTO = 40;

export type UsuarioTutor = { id: string; nombre: string };

const errorSesionNoEncontrada = () =>
  new ErrorApi(404, "no_encontrado", "No existe esa sesión. Puede que se haya borrado: vuelve al inicio.");

// ---------------------------------------------------------------------------------------------------------
// Filas y conversión
// ---------------------------------------------------------------------------------------------------------

type FilaSesion = {
  id: string;
  perfil_id: string;
  tipo: TipoSesion;
  estado: EstadoSesion;
  iniciada_en: Date;
  finalizada_en: Date | null;
  duracion_segundos: number | null;
  resumen: string | null;
  tarea_manana: string | null;
  version_prompt: string | null;
  /** La unidad del currículo con la que se abrió (conversación o lección). */
  unidad_id: string | null;
};

const COLUMNAS_SESION = `s.id, s.perfil_id, s.tipo, s.estado, s.iniciada_en, s.finalizada_en, s.duracion_segundos, s.resumen,
  s.tarea_manana, s.version_prompt, s.unidad_id`;

export const aSesion = (f: FilaSesion): Sesion => ({
  id: f.id,
  perfilId: f.perfil_id,
  tipo: f.tipo,
  estado: f.estado,
  iniciadaEn: f.iniciada_en.toISOString(),
  finalizadaEn: f.finalizada_en?.toISOString() ?? null,
  duracionSegundos: f.duracion_segundos,
  resumen: f.resumen === null ? null : CIFRADAS.resumen.descifrar(f.id, f.resumen),
  tareaManana: f.tarea_manana === null ? null : CIFRADAS.tareaManana.descifrar(f.id, f.tarea_manana),
});

type FilaMensaje = { id: string; orden: number; rol: "usuario" | "tutor"; contenido: string; creado_en: Date; origen: OrigenMensaje };

const COLUMNAS_MENSAJE = "id, orden, rol, contenido, creado_en, origen";

const aMensaje = (f: FilaMensaje): Mensaje => ({
  id: f.id,
  orden: f.orden,
  rol: f.rol,
  contenido: CIFRADAS.mensaje.descifrar(f.id, f.contenido),
  creadoEn: f.creado_en.toISOString(),
  origen: f.origen,
});

/** Lo que acompaña a un mensaje dictado por voz (ADR 0013): las palabras dudosas que siguen en el texto enviado. */
export type DatosVozMensaje = { palabrasDudosas: readonly PalabraDudosa[] };

/** La sesión si es de un perfil del usuario; si no, 404. Con `bloquear`, `FOR UPDATE` de la sesión. */
async function buscarSesion(db: Consultor, usuarioId: string, sesionId: string, bloquear = false): Promise<FilaSesion> {
  const { rows } = await db.query<FilaSesion>(
    `SELECT ${COLUMNAS_SESION} FROM sesiones s JOIN perfiles_idioma p ON p.id = s.perfil_id
     WHERE s.id = $1 AND p.usuario_id = $2${bloquear ? " FOR UPDATE OF s" : ""}`,
    [sesionId, usuarioId],
  );
  const fila = rows[0];
  if (!fila) throw errorSesionNoEncontrada();
  return fila;
}

async function mensajesDe(db: Consultor, sesionId: string): Promise<Mensaje[]> {
  const { rows } = await db.query<FilaMensaje>(
    `SELECT ${COLUMNAS_MENSAJE} FROM mensajes_sesion WHERE sesion_id = $1 ORDER BY orden`,
    [sesionId],
  );
  return rows.map(aMensaje);
}

/** Las palabras dudosas guardadas de los mensajes por voz de la sesión, por id de mensaje (para el análisis). */
async function dudosasDe(db: Consultor, sesionId: string): Promise<Map<string, PalabraDudosa[]>> {
  const { rows } = await db.query<{ id: string; palabras_dudosas: string }>(
    "SELECT id, palabras_dudosas FROM mensajes_sesion WHERE sesion_id = $1 AND palabras_dudosas IS NOT NULL",
    [sesionId],
  );
  return new Map(rows.map((f) => [f.id, esquemaPalabrasDudosas.parse(JSON.parse(CIFRADAS.palabrasDudosas.descifrar(f.id, f.palabras_dudosas)))]));
}

async function insertarMensaje(
  db: Consultor,
  sesionId: string,
  rol: "usuario" | "tutor",
  contenido: string,
  voz?: DatosVozMensaje,
): Promise<Mensaje> {
  // El id se elige aquí: el cifrado lo lleva en sus datos asociados.
  const id = randomUUID();
  const dudosas = voz?.palabrasDudosas.length ? CIFRADAS.palabrasDudosas.cifrar(id, JSON.stringify(voz.palabrasDudosas)) : null;
  const { rows } = await db.query<FilaMensaje>(
    `INSERT INTO mensajes_sesion (id, sesion_id, orden, rol, contenido, origen, palabras_dudosas)
     VALUES ($1, $2, (SELECT COALESCE(max(orden) + 1, 0) FROM mensajes_sesion WHERE sesion_id = $2), $3, $4, $5, $6)
     RETURNING ${COLUMNAS_MENSAJE}`,
    [id, sesionId, rol, CIFRADAS.mensaje.cifrar(id, contenido), voz ? "voz" : "texto", dudosas],
  );
  return aMensaje(rows[0] as FilaMensaje);
}

/** La transcripción para los prompts: con el origen de cada mensaje y, en los dictados, sus palabras dudosas. */
const transcripcion = (mensajes: readonly Mensaje[], dudosas: ReadonlyMap<string, PalabraDudosa[]> = new Map()): MensajeTranscripcion[] =>
  mensajes.map((m) => ({ rol: m.rol, contenido: m.contenido, origen: m.origen, palabrasDudosas: dudosas.get(m.id) }));

// ---------------------------------------------------------------------------------------------------------
// Consultas
// ---------------------------------------------------------------------------------------------------------

export async function listarSesiones(db: Consultor, perfilId: string, limite = 50): Promise<Sesion[]> {
  const { rows } = await db.query<FilaSesion>(
    `SELECT ${COLUMNAS_SESION} FROM sesiones s WHERE s.perfil_id = $1 ORDER BY s.iniciada_en DESC LIMIT $2`,
    [perfilId, limite],
  );
  return rows.map(aSesion);
}

/** La sesión en curso del perfil y la última terminada (para el detalle del perfil). */
export async function sesionesDestacadas(db: Consultor, perfilId: string): Promise<{ ultimaSesion: Sesion | null; sesionEnCurso: Sesion | null }> {
  const { rows } = await db.query<FilaSesion & { en_curso: boolean }>(
    `(SELECT ${COLUMNAS_SESION}, true AS en_curso FROM sesiones s WHERE s.perfil_id = $1 AND s.estado = 'en_curso'
      ORDER BY s.iniciada_en DESC LIMIT 1)
     UNION ALL
     (SELECT ${COLUMNAS_SESION}, false AS en_curso FROM sesiones s WHERE s.perfil_id = $1 AND s.estado <> 'en_curso'
      ORDER BY s.iniciada_en DESC LIMIT 1)`,
    [perfilId],
  );
  const enCurso = rows.find((f) => f.en_curso);
  const ultima = rows.find((f) => !f.en_curso);
  return { sesionEnCurso: enCurso ? aSesion(enCurso) : null, ultimaSesion: ultima ? aSesion(ultima) : null };
}

/** El análisis guardado y, en una lección, lo que se guardó de la unidad (mismo JSON cifrado). */
type AnalisisGuardado = { analisis: Analisis; leccion: LeccionGuardada | null };

async function analisisDe(db: Consultor, sesionId: string): Promise<AnalisisGuardado | null> {
  const { rows } = await db.query<{ datos: string }>("SELECT datos FROM analisis_sesion WHERE sesion_id = $1", [sesionId]);
  if (!rows[0]) return null;
  const json = JSON.parse(CIFRADAS.analisis.descifrar(sesionId, rows[0].datos)) as { leccion?: unknown };
  return {
    analisis: esquemaAnalisis.parse(json),
    leccion: json.leccion === undefined ? null : esquemaLeccionGuardada.parse(json.leccion),
  };
}

/** El resultado de una lección para el contrato: los id de las unidades, con su nombre. */
async function aResultadoLeccion(db: Consultor, guardada: LeccionGuardada): Promise<ResultadoLeccion> {
  const unidades = await unidadesPorId(db, [guardada.unidadId, guardada.unidadSiguienteId]);
  const unidad = (id: string | null) => (id === null ? null : (unidades.get(id) ?? null));
  return {
    unidad: unidad(guardada.unidadId),
    objetivosCumplidos: guardada.objetivosCumplidos,
    porQue: guardada.porQue,
    unidadSiguiente: unidad(guardada.unidadSiguienteId),
  };
}

export type DetalleSesion = {
  sesion: Sesion;
  mensajes: Mensaje[];
  analisis: Analisis | null;
  evaluacion: Evaluacion | null;
  leccion: ResultadoLeccion | null;
};

/**
 * La sesión con sus mensajes y su resultado, si ya se finalizó: el análisis (conversación y lección), la
 * evaluación (evaluación) y lo que dijo el análisis de la unidad (lección).
 */
export async function detalleSesion(db: Consultor, usuarioId: string, sesionId: string): Promise<DetalleSesion> {
  const fila = await buscarSesion(db, usuarioId, sesionId);
  const [mensajes, guardado, evaluacion] = await Promise.all([
    mensajesDe(db, sesionId),
    fila.tipo === "evaluacion" ? Promise.resolve(null) : analisisDe(db, sesionId),
    fila.tipo === "evaluacion" ? evaluacionDeSesion(db, sesionId) : Promise.resolve(null),
  ]);
  const leccion = fila.tipo === "leccion" && guardado?.leccion ? await aResultadoLeccion(db, guardado.leccion) : null;
  return { sesion: aSesion(fila), mensajes, analisis: guardado?.analisis ?? null, evaluacion, leccion };
}

/**
 * Borra la sesión y todo lo que salió de ella, en una transacción (docs/API.md):
 *
 * - Sus mensajes y su análisis (en cascada).
 * - Su evaluación, si la tiene; los niveles del perfil vuelven a los de la evaluación anterior que quede (o a
 *   «sin evaluar» si no queda ninguna).
 * - Sus apariciones de errores. Un error que solo venía de esta sesión se borra; el resto recupera como ejemplo
 *   la última aparición que le quede y recalcula `veces_visto`, `primera_vez` y `ultima_vez`.
 * - Las tarjetas creadas en esta sesión que no se han repasado nunca. Las ya repasadas se quedan (son trabajo del
 *   alumno, con su historial de repaso), pero sin enlace a la sesión (`sesion_origen_id` pasa a NULL).
 */
export async function borrarSesion(pool: Pool, usuarioId: string, sesionId: string): Promise<void> {
  await enTransaccion(pool, async (cliente) => {
    const sesion = await buscarSesion(cliente, usuarioId, sesionId, true);
    // El perfil, bloqueado: un análisis o una evaluación a la vez no pisan el recálculo.
    await buscarPerfil(cliente, usuarioId, sesion.perfil_id, true);

    const { rowCount: evaluaciones } = await cliente.query("DELETE FROM evaluaciones WHERE sesion_id = $1", [sesionId]);
    if (evaluaciones) await recalcularNiveles(cliente, sesion.perfil_id);

    const { rows: afectados } = await cliente.query<{ error_id: string }>(
      "DELETE FROM apariciones_error WHERE sesion_id = $1 RETURNING error_id",
      [sesionId],
    );
    for (const errorId of new Set(afectados.map((a) => a.error_id))) await recalcularError(cliente, errorId);

    await cliente.query(
      `DELETE FROM tarjetas_vocabulario t
       WHERE t.sesion_origen_id = $1 AND t.ultimo_repaso IS NULL AND t.repeticiones = 0
         AND NOT EXISTS (SELECT 1 FROM repasos_tarjeta r WHERE r.tarjeta_id = t.id)`,
      [sesionId],
    );
    await cliente.query("DELETE FROM sesiones WHERE id = $1", [sesionId]);
  });
}

/**
 * Niveles del perfil según las evaluaciones que quedan: los de la más reciente y, en las orales que esa no midió, el
 * último nivel que tuvieron (`nivelesDelHistorial`, ADR 0015). Sin ninguna, todo sin evaluar (vuelve la inicial).
 */
async function recalcularNiveles(db: Consultor, perfilId: string): Promise<void> {
  const { rows } = await db.query<{ niveles: Niveles; creada_en: Date }>(
    "SELECT niveles, creada_en FROM evaluaciones WHERE perfil_id = $1 ORDER BY creada_en DESC, id DESC",
    [perfilId],
  );
  const n = nivelesDelHistorial(rows.map((f) => f.niveles));
  await db.query(
    `UPDATE perfiles_idioma SET nivel_comprension_oral = $2, nivel_expresion_oral = $3, nivel_lectura = $4,
       nivel_escritura = $5, nivel_gramatica = $6, nivel_vocabulario = $7, fecha_ultima_evaluacion = $8
     WHERE id = $1`,
    [perfilId, n.comprension_oral, n.expresion_oral, n.lectura, n.escritura, n.gramatica, n.vocabulario, rows[0]?.creada_en ?? null],
  );
}

type FilaAparicion = { id: string; dicho: string; correccion: string; explicacion: string | null };

/**
 * Tras quitar apariciones de un error: si no le queda ninguna, se borra; si no, su ejemplo pasa a ser la última
 * aparición que quede y se recalculan los contadores. Las apariciones guardadas antes de que tuvieran explicación
 * dejan la explicación vacía: la anterior podía citar la sesión borrada.
 */
async function recalcularError(db: Consultor, errorId: string): Promise<void> {
  const { rows: [resumen] } = await db.query<{ n: number; primera: Date | null; ultima: Date | null }>(
    "SELECT count(*)::int AS n, min(creada_en) AS primera, max(creada_en) AS ultima FROM apariciones_error WHERE error_id = $1",
    [errorId],
  );
  if (!resumen?.n) {
    await db.query("DELETE FROM errores WHERE id = $1", [errorId]);
    return;
  }
  const { rows } = await db.query<FilaAparicion>(
    "SELECT id, dicho, correccion, explicacion FROM apariciones_error WHERE error_id = $1 ORDER BY creada_en DESC, id DESC LIMIT 1",
    [errorId],
  );
  const ultima = rows[0] as FilaAparicion;
  const explicacion = ultima.explicacion === null ? "" : CIFRADAS.aparicionExplicacion.descifrar(ultima.id, ultima.explicacion);
  await db.query(
    `UPDATE errores SET dicho = $2, correccion = $3, explicacion = $4, veces_visto = $5, primera_vez = $6, ultima_vez = $7
     WHERE id = $1`,
    [
      errorId,
      CIFRADAS.errorDicho.cifrar(errorId, CIFRADAS.aparicionDicho.descifrar(ultima.id, ultima.dicho)),
      CIFRADAS.errorCorreccion.cifrar(errorId, CIFRADAS.aparicionCorreccion.descifrar(ultima.id, ultima.correccion)),
      CIFRADAS.errorExplicacion.cifrar(errorId, explicacion),
      resumen.n,
      resumen.primera,
      resumen.ultima,
    ],
  );
}

// ---------------------------------------------------------------------------------------------------------
// Abrir
// ---------------------------------------------------------------------------------------------------------

/**
 * System prompt de una sesión nueva y la versión del prompt que usa. En una lección, también el prompt que genera
 * la lección (con el mismo contexto) y su versión.
 */
type SistemaPreparado = { sistema: string; version: string; leccion?: { prompt: string; version: string } };

async function prepararSistema(
  db: Consultor,
  usuario: UsuarioTutor,
  perfil: FilaPerfil,
  tipo: TipoSesionAbrible,
  ahora: Date,
): Promise<SistemaPreparado> {
  const idioma = await idiomaContexto(db, perfil.idioma_codigo);
  const niveles = nivelesDe(perfil);
  if (tipo === "evaluacion") {
    const prompt = cargarPrompt(PROMPTS.evaluacion);
    const variables = variablesEvaluacion({
      nombre: usuario.nombre,
      idioma,
      modo: perfil.modo,
      tipo: await tipoEvaluacion(db, perfil.id),
      niveles,
      ahora,
    });
    return { sistema: rellenarPrompt(prompt, variables), version: prompt.version };
  }
  const unidad = await unidadContexto(db, perfil.unidad_actual_id);
  if (tipo === "leccion" && !unidad) {
    throw new ErrorApi(409, "sin_unidad", "Este idioma no tiene ninguna unidad del currículo para hacer una lección. Empieza una conversación.");
  }
  const datos = {
    nombre: usuario.nombre,
    idioma,
    modo: perfil.modo,
    niveles,
    erroresActivos: await erroresActivosContexto(db, perfil.id),
    tarjetas: await tarjetasPendientes(db, perfil.id, ahora),
    unidad,
    ahora,
  };
  if (tipo === "leccion") {
    const practica = cargarPrompt(PROMPTS.leccionPractica);
    const leccion = cargarPrompt(PROMPTS.leccion);
    return {
      sistema: rellenarPrompt(practica, variablesPracticaLeccion(datos)),
      version: practica.version,
      leccion: { prompt: rellenarPrompt(leccion, variablesLeccion(datos)), version: leccion.version },
    };
  }
  const prompt = cargarPrompt(PROMPTS.tutor);
  return { sistema: rellenarPrompt(prompt, variablesTutor(datos)), version: prompt.version };
}

/**
 * Abre una sesión con el saludo del tutor o, en una lección, con la lección del día como primer mensaje. Si el
 * perfil ya tiene una en curso, la devuelve (`nueva: false`). Si la IA falla al saludar o al generar la lección (o
 * se agota la cuota, o se cancela con `señal`), la sesión recién creada se borra y se lanza el error: se puede
 * reintentar.
 */
export async function abrirSesion(
  { pool, ia, limitesIA }: Dependencias,
  usuario: UsuarioTutor,
  perfilId: string,
  tipo: TipoSesionAbrible,
  señal?: AbortSignal,
): Promise<{ sesion: Sesion; mensajes: Mensaje[]; nueva: boolean }> {
  const ahora = new Date();
  const preparada = await enTransaccion(pool, async (cliente) => {
    // Bloquear el perfil serializa las aperturas: dos peticiones a la vez no crean dos sesiones en curso.
    const perfil = await buscarPerfil(cliente, usuario.id, perfilId, true);
    const { rows: enCurso } = await cliente.query<FilaSesion>(
      `SELECT ${COLUMNAS_SESION} FROM sesiones s WHERE s.perfil_id = $1 AND s.estado = 'en_curso' ORDER BY s.iniciada_en DESC LIMIT 1`,
      [perfil.id],
    );
    if (enCurso[0]) return { tipo: "existente", fila: enCurso[0] } as const;
    const { sistema, version, leccion } = await prepararSistema(cliente, usuario, perfil, tipo, ahora);
    const id = randomUUID();
    const { rows } = await cliente.query<FilaSesion>(
      `INSERT INTO sesiones AS s (id, perfil_id, tipo, unidad_id, version_prompt, version_prompt_leccion, prompt_sistema)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${COLUMNAS_SESION}`,
      [
        id,
        perfil.id,
        tipo,
        tipo === "evaluacion" ? null : perfil.unidad_actual_id,
        version,
        leccion?.version ?? null,
        CIFRADAS.promptSistema.cifrar(id, sistema),
      ],
    );
    return { tipo: "creada", fila: rows[0] as FilaSesion, sistema, leccion } as const;
  });

  if (preparada.tipo === "existente") {
    return { sesion: aSesion(preparada.fila), mensajes: await mensajesDe(pool, preparada.fila.id), nueva: false };
  }

  const { fila: creada, sistema, leccion } = preparada;
  let liberar: (() => Promise<void>) | undefined;
  try {
    liberar = await limitesIA.reservar(usuario.id);
    let primerMensaje: { texto: string; modelo: string };
    if (leccion) {
      // La lección sale estructurada (validada con zod) y se guarda como texto legible: es lo que ve el alumno y lo
      // que la práctica tiene como primer mensaje del tutor en cada turno.
      const generada = await ia.generarEstructurado({ prompt: leccion.prompt, esquema: esquemaLeccion, esfuerzo: "medium", señal });
      primerMensaje = { texto: formatearLeccion(generada.datos), modelo: generada.modelo };
    } else {
      primerMensaje = await consumirConversacion(ia.conversar({ sistema, mensajes: mensajesParaIA([]), esfuerzo: "low", señal }));
    }
    const mensaje = await insertarMensaje(pool, creada.id, "tutor", primerMensaje.texto);
    await pool.query("UPDATE sesiones SET modelo = $2 WHERE id = $1", [creada.id, primerMensaje.modelo]);
    return { sesion: aSesion(creada), mensajes: [mensaje], nueva: true };
  } catch (error) {
    await pool.query("DELETE FROM sesiones WHERE id = $1", [creada.id]).catch(() => undefined);
    throw error;
  } finally {
    await liberar?.();
  }
}

// ---------------------------------------------------------------------------------------------------------
// Turnos
// ---------------------------------------------------------------------------------------------------------

/**
 * Guarda el mensaje del usuario (antes de llamar a la IA) y devuelve lo que hace falta para el turno: el
 * system prompt de la sesión y el historial completo. 409 si la sesión no está en curso o llega al límite.
 *
 * Reenvío tras un fallo de la IA: si el último mensaje de la sesión es del usuario, sigue sin respuesta y tiene
 * el mismo contenido, se reutiliza en lugar de guardarlo dos veces.
 *
 * Con `voz`, el mensaje se guarda como dictado (`origen = 'voz'`) con sus palabras dudosas cifradas (ADR 0013).
 */
export async function empezarTurno(
  pool: Pool,
  usuarioId: string,
  sesionId: string,
  contenido: string,
  voz?: DatosVozMensaje,
): Promise<{ mensajeUsuario: Mensaje; sistema: string; historial: MensajeTranscripcion[] }> {
  return enTransaccion(pool, async (cliente) => {
    const sesion = await buscarSesion(cliente, usuarioId, sesionId, true);
    if (sesion.estado !== "en_curso") {
      throw new ErrorApi(409, "sesion_cerrada", "Esta sesión ya ha terminado. Empieza una nueva para seguir practicando.");
    }
    const { rows } = await cliente.query<{ prompt_sistema: string | null }>("SELECT prompt_sistema FROM sesiones WHERE id = $1", [sesionId]);
    const sistemaCifrado = rows[0]?.prompt_sistema;
    if (!sistemaCifrado) throw new Error(`La sesión ${sesionId} no tiene system prompt`);

    const mensajes = await mensajesDe(cliente, sesionId);
    const ultimo = mensajes.at(-1);
    let mensajeUsuario: Mensaje;
    if (ultimo?.rol === "usuario" && ultimo.contenido === contenido) {
      mensajeUsuario = ultimo;
    } else {
      // Este mensaje y la respuesta del tutor tienen que caber.
      if (mensajes.length + 2 > MAX_MENSAJES_SESION) {
        throw new ErrorApi(409, "limite_mensajes", "Esta sesión ha llegado al máximo de mensajes. Termínala para ver el análisis y empieza otra.");
      }
      mensajeUsuario = await insertarMensaje(cliente, sesionId, "usuario", contenido, voz);
      mensajes.push(mensajeUsuario);
    }
    return { mensajeUsuario, sistema: CIFRADAS.promptSistema.descifrar(sesionId, sistemaCifrado), historial: transcripcion(mensajes) };
  });
}

/** Guarda la respuesta del tutor al terminar el turno. 404 si la sesión se ha borrado mientras tanto. */
export async function guardarRespuesta(pool: Pool, usuarioId: string, sesionId: string, texto: string, modelo: string): Promise<Mensaje> {
  return enTransaccion(pool, async (cliente) => {
    await buscarSesion(cliente, usuarioId, sesionId, true);
    const mensaje = await insertarMensaje(cliente, sesionId, "tutor", texto);
    await cliente.query("UPDATE sesiones SET modelo = $2 WHERE id = $1", [sesionId, modelo]);
    return mensaje;
  });
}

// ---------------------------------------------------------------------------------------------------------
// Finalizar
// ---------------------------------------------------------------------------------------------------------

export type ResultadoFinalizar =
  | { sesion: Sesion; analisis: Analisis }
  | { sesion: Sesion; analisis: Analisis; leccion: ResultadoLeccion }
  | { sesion: Sesion; evaluacion: Evaluacion };

/**
 * Termina la sesión y la analiza (conversación y lección) o la evalúa (evaluación). Si la IA falla, la sesión queda
 * en `fallida` y se puede volver a llamar. Si ya estaba analizada, devuelve el resultado guardado.
 */
export async function finalizarSesion(
  deps: Dependencias,
  usuarioId: string,
  sesionId: string,
  señal?: AbortSignal,
): Promise<ResultadoFinalizar> {
  const { pool, limitesIA } = deps;
  const fila = await buscarSesion(pool, usuarioId, sesionId);
  if (fila.estado === "analizada") return resultadoGuardado(pool, fila);

  const guardados = await mensajesDe(pool, sesionId);
  if (!guardados.some((m) => m.rol === "usuario")) {
    throw new ErrorApi(409, "sesion_vacia", "Todavía no has escrito nada en esta sesión. Contesta al tutor al menos una vez antes de terminarla.");
  }
  // Con el origen de cada mensaje y las palabras dudosas de los dictados (ADR 0013).
  const mensajes = transcripcion(guardados, await dudosasDe(pool, sesionId));

  // Antes de tocar nada: sin cuota o con otra llamada en marcha, la sesión se queda como estaba.
  const liberar = await limitesIA.reservar(usuarioId);
  try {
    return await cerrarYAnalizar(deps, usuarioId, fila, mensajes, señal);
  } finally {
    await liberar();
  }
}

async function cerrarYAnalizar(
  deps: Dependencias,
  usuarioId: string,
  fila: FilaSesion,
  mensajes: readonly MensajeTranscripcion[],
  señal: AbortSignal | undefined,
): Promise<ResultadoFinalizar> {
  const { pool, ia } = deps;
  const sesionId = fila.id;
  // Se cierra ya: no admite más mensajes aunque el análisis falle. Si se reintenta, se conserva la hora del cierre.
  await pool.query(
    `UPDATE sesiones SET estado = 'finalizada', finalizada_en = COALESCE(finalizada_en, now()),
       duracion_segundos = COALESCE(duracion_segundos, GREATEST(0, round(extract(epoch FROM now() - iniciada_en)))::int)
     WHERE id = $1`,
    [sesionId],
  );
  const perfil = await buscarPerfil(pool, usuarioId, fila.perfil_id);
  try {
    return fila.tipo === "evaluacion"
      ? await evaluar(pool, ia, usuarioId, sesionId, perfil, mensajes, señal)
      : await analizar(deps, usuarioId, fila, perfil, mensajes, señal);
  } catch (error) {
    if (!(error instanceof IAAbortada)) {
      await pool.query("UPDATE sesiones SET estado = 'fallida' WHERE id = $1 AND estado = 'finalizada'", [sesionId]).catch(() => undefined);
    }
    throw error;
  }
}

async function resultadoGuardado(db: Consultor, fila: FilaSesion): Promise<ResultadoFinalizar> {
  if (fila.tipo === "evaluacion") {
    const evaluacion = await evaluacionDeSesion(db, fila.id);
    if (evaluacion) return { sesion: aSesion(fila), evaluacion };
  } else {
    const guardado = await analisisDe(db, fila.id);
    if (guardado?.leccion) return { sesion: aSesion(fila), analisis: guardado.analisis, leccion: await aResultadoLeccion(db, guardado.leccion) };
    if (guardado) return { sesion: aSesion(fila), analisis: guardado.analisis };
  }
  throw new Error(`La sesión ${fila.id} está analizada pero no tiene resultado guardado`);
}

/** Vuelve a leer la sesión dentro de la transacción final: si se ha borrado mientras la IA trabajaba, 404. */
async function sesionParaCerrar(db: Consultor, usuarioId: string, sesionId: string): Promise<void> {
  const sesion = await buscarSesion(db, usuarioId, sesionId, true);
  if (sesion.estado === "analizada") {
    throw new ErrorApi(409, "sesion_cerrada", "Esta sesión ya se ha analizado. Recarga la página para ver el resultado.");
  }
}

async function evaluar(
  pool: Pool,
  ia: ProveedorIA,
  usuarioId: string,
  sesionId: string,
  perfil: FilaPerfil,
  mensajes: readonly MensajeTranscripcion[],
  señal?: AbortSignal,
): Promise<ResultadoFinalizar> {
  const idioma = await idiomaContexto(pool, perfil.idioma_codigo);
  const tipo = await tipoEvaluacion(pool, perfil.id);
  // En una reevaluación, los niveles de los que parte (los del perfil, que son los de la evaluación anterior): van al
  // prompt y se guardan con la evaluación para compararlos (ADR 0015).
  const anteriores = nivelesDe(perfil);
  const prompt = cargarPrompt(PROMPTS.evaluacionResultado);
  const texto = rellenarPrompt(prompt, variablesResultadoEvaluacion({ idioma, modo: perfil.modo, tipo, niveles: anteriores, mensajes }));
  let resultado: ResultadoEstructurado<ResultadoEvaluacion>;
  let comentario: string | null = null;
  if (tipo === "reevaluacion") {
    const r = await ia.generarEstructurado({ prompt: texto, esquema: esquemaResultadoReevaluacion, esfuerzo: "high", señal });
    resultado = r;
    comentario = r.datos.comentarioCambios;
  } else {
    resultado = await ia.generarEstructurado({ prompt: texto, esquema: esquemaResultadoEvaluacion, esfuerzo: "high", señal });
  }
  const { justificacion } = resultado.datos;
  // La expresión oral solo se puede estimar si hubo intervenciones por voz: sin ellas, null diga lo que diga el modelo.
  const niveles = contarTurnosVoz(mensajes).voz > 0 ? resultado.datos.niveles : { ...resultado.datos.niveles, expresion_oral: null };

  return enTransaccion(pool, async (cliente) => {
    await sesionParaCerrar(cliente, usuarioId, sesionId);
    const id = randomUUID();
    const { rows } = await cliente.query<FilaEvaluacion>(
      `INSERT INTO evaluaciones (id, perfil_id, sesion_id, tipo, niveles, justificacion, niveles_anteriores, comentario_cambios, modelo,
         version_prompt)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING ${COLUMNAS_EVALUACION}`,
      [
        id,
        perfil.id,
        sesionId,
        tipo,
        JSON.stringify(niveles),
        CIFRADAS.justificacion.cifrar(id, justificacion),
        comentario === null ? null : JSON.stringify(anteriores),
        comentario === null ? null : CIFRADAS.comentarioCambios.cifrar(id, comentario),
        resultado.modelo,
        prompt.version,
      ],
    );
    // Al perfil, los niveles medidos; las orales que esta vez no se midieron (sin voz) conservan el nivel de antes
    // (ADR 0015). La evaluación guarda lo medido, con esas en null. Con una evaluación nueva vuelve a contar el plazo:
    // el aplazamiento ya no sirve.
    const delPerfil = nivelesDelHistorial([niveles, anteriores]);
    await cliente.query(
      `UPDATE perfiles_idioma SET nivel_comprension_oral = $2, nivel_expresion_oral = $3, nivel_lectura = $4,
         nivel_escritura = $5, nivel_gramatica = $6, nivel_vocabulario = $7, fecha_ultima_evaluacion = now(),
         reevaluacion_pospuesta_hasta = NULL
       WHERE id = $1`,
      [
        perfil.id,
        delPerfil.comprension_oral,
        delPerfil.expresion_oral,
        delPerfil.lectura,
        delPerfil.escritura,
        delPerfil.gramatica,
        delPerfil.vocabulario,
      ],
    );
    if (tipo === "inicial") await alinearUnidadConNivel(cliente, perfil.id, perfil.idioma_codigo, delPerfil);
    const sesion = await marcarAnalizada(cliente, sesionId, null, null);
    return { sesion, evaluacion: aEvaluacion(rows[0] as FilaEvaluacion) };
  });
}

async function marcarAnalizada(db: Consultor, sesionId: string, resumen: string | null, tareaManana: string | null): Promise<Sesion> {
  const { rows } = await db.query<FilaSesion>(
    `UPDATE sesiones s SET estado = 'analizada', resumen = $2, tarea_manana = $3 WHERE s.id = $1 RETURNING ${COLUMNAS_SESION}`,
    [
      sesionId,
      resumen === null ? null : CIFRADAS.resumen.cifrar(sesionId, resumen),
      tareaManana === null ? null : CIFRADAS.tareaManana.cifrar(sesionId, tareaManana),
    ],
  );
  return aSesion(rows[0] as FilaSesion);
}

type FilaErrorGuardado = { id: string; clave_patron: string; estado: "activo" | "superado"; sesiones_sin_aparecer: number };

/** Lo que devuelve la IA al analizar: el análisis y, en una lección, el veredicto sobre la unidad. */
type AnalisisIA = {
  salida: SalidaAnalisis;
  veredicto: { objetivosCumplidos: boolean; porQue: string } | null;
  modelo: string;
  version: string;
  tokens: { entrada: number; salida: number };
};

async function pedirAnalisis(
  { pool, ia }: Dependencias,
  fila: FilaSesion,
  perfil: FilaPerfil,
  categorias: readonly { clave: string; nombre: string }[],
  mensajes: readonly MensajeTranscripcion[],
  señal?: AbortSignal,
): Promise<AnalisisIA> {
  const datos = {
    idioma: await idiomaContexto(pool, perfil.idioma_codigo),
    modo: perfil.modo,
    niveles: nivelesDe(perfil),
    categorias,
    erroresActivos: await erroresActivosContexto(pool, perfil.id),
    mensajes,
  };
  if (fila.tipo === "leccion") {
    const prompt = cargarPrompt(PROMPTS.analisisLeccion);
    const variables = variablesAnalisisLeccion({ ...datos, unidad: await unidadContexto(pool, fila.unidad_id) });
    const r = await ia.generarEstructurado({ prompt: rellenarPrompt(prompt, variables), esquema: esquemaSalidaAnalisisLeccion, esfuerzo: "high", señal });
    const { objetivosCumplidos, porQue, ...salida } = r.datos;
    return { salida, veredicto: { objetivosCumplidos, porQue }, modelo: r.modelo, version: prompt.version, tokens: r.tokens };
  }
  const prompt = cargarPrompt(PROMPTS.analisis);
  const r = await ia.generarEstructurado({ prompt: rellenarPrompt(prompt, variablesAnalisis(datos)), esquema: esquemaSalidaAnalisis, esfuerzo: "high", señal });
  return { salida: r.datos, veredicto: null, modelo: r.modelo, version: prompt.version, tokens: r.tokens };
}

async function analizar(
  deps: Dependencias,
  usuarioId: string,
  fila: FilaSesion,
  perfil: FilaPerfil,
  mensajes: readonly MensajeTranscripcion[],
  señal?: AbortSignal,
): Promise<ResultadoFinalizar> {
  const { pool, erroresSesionesParaSuperar } = deps;
  const sesionId = fila.id;
  const categorias = await categoriasDeIdioma(pool, perfil.idioma_codigo);
  const resultado = await pedirAnalisis(deps, fila, perfil, categorias, mensajes, señal);
  const { salida, veredicto } = resultado;
  const ahora = new Date();
  const idCategoria = new Map(categorias.map((c) => [c.clave, c.id]));

  return enTransaccion(pool, async (cliente) => {
    await sesionParaCerrar(cliente, usuarioId, sesionId);
    // En una lección, el perfil bloqueado (después de la sesión, como al borrarla): dos lecciones a la vez o un
    // cambio de unidad a mano no se pisan al mover el currículo.
    const perfilBloqueado = veredicto ? await buscarPerfil(cliente, usuarioId, perfil.id, true) : null;
    // Bloqueados: dos análisis del mismo perfil a la vez no cuentan dos veces la misma ausencia.
    const { rows: guardados } = await cliente.query<FilaErrorGuardado>(
      "SELECT id, clave_patron, estado, sesiones_sin_aparecer FROM errores WHERE perfil_id = $1 ORDER BY primera_vez, id FOR UPDATE",
      [perfil.id],
    );
    const existentes: ErrorGuardado[] = guardados.map((f) => ({
      id: f.id,
      clavePatron: f.clave_patron,
      estado: f.estado,
      sesionesSinAparecer: f.sesiones_sin_aparecer,
    }));
    const detectados = prepararDetectados(salida.errores, perfil.idioma_codigo, new Set(idCategoria.keys()), new Set(existentes.map((e) => e.clavePatron)));
    const operaciones = registrarErrores(existentes, detectados, erroresSesionesParaSuperar, ahora);
    for (const operacion of operaciones) await aplicarOperacion(cliente, perfil.id, sesionId, operacion, idCategoria);

    for (const expresion of salida.expresionesNuevas) {
      const t = tarjetaNueva(ahora);
      const id = randomUUID();
      await cliente.query(
        `INSERT INTO tarjetas_vocabulario (id, perfil_id, expresion, traduccion, ejemplo, sesion_origen_id, estado, estabilidad,
           dificultad, vence, ultimo_repaso, repeticiones, lapsos)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
         ON CONFLICT (perfil_id, lower(expresion)) DO NOTHING`,
        [id, perfil.id, expresion.expresion, expresion.traduccion, CIFRADAS.tarjetaEjemplo.cifrar(id, expresion.ejemplo), sesionId,
          t.estado, t.estabilidad, t.dificultad, t.vence, t.ultimoRepaso, t.repeticiones, t.lapsos],
      );
    }

    const analisis: Analisis = { ...salida, errores: detectados, erroresSuperados: erroresSuperados(operaciones) };
    let leccion: LeccionGuardada | null = null;
    if (veredicto && perfilBloqueado) {
      const unidadSiguienteId = await aplicarLeccion(cliente, perfilBloqueado, fila.unidad_id, veredicto.objetivosCumplidos);
      leccion = { unidadId: fila.unidad_id, ...veredicto, unidadSiguienteId };
    }
    // El veredicto de la lección va en el mismo JSON cifrado que el análisis (el `porQue` cita al alumno).
    const datos = leccion ? { ...analisis, leccion } : analisis;
    await cliente.query(
      `INSERT INTO analisis_sesion (sesion_id, datos, modelo, version_prompt, tokens_entrada, tokens_salida)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (sesion_id) DO UPDATE SET datos = EXCLUDED.datos, modelo = EXCLUDED.modelo,
         version_prompt = EXCLUDED.version_prompt, tokens_entrada = EXCLUDED.tokens_entrada,
         tokens_salida = EXCLUDED.tokens_salida, creado_en = now()`,
      [sesionId, CIFRADAS.analisis.cifrar(sesionId, JSON.stringify(datos)), resultado.modelo, resultado.version, resultado.tokens.entrada, resultado.tokens.salida],
    );
    const sesion = await marcarAnalizada(cliente, sesionId, salida.resumen, salida.tareaManana);
    return leccion ? { sesion, analisis, leccion: await aResultadoLeccion(cliente, leccion) } : { sesion, analisis };
  });
}

/** Aplica una operación de `registrarErrores` y apunta cada aparición en `apariciones_error`. */
async function aplicarOperacion(
  db: Consultor,
  perfilId: string,
  sesionId: string,
  operacion: OperacionError,
  idCategoria: ReadonlyMap<string, number>,
): Promise<void> {
  switch (operacion.tipo) {
    case "ausente":
      await db.query("UPDATE errores SET sesiones_sin_aparecer = $2 WHERE id = $1", [operacion.id, operacion.sesionesSinAparecer]);
      return;
    case "superar":
      await db.query(
        "UPDATE errores SET estado = 'superado', superado_en = $3, sesiones_sin_aparecer = $2 WHERE id = $1",
        [operacion.id, operacion.sesionesSinAparecer, operacion.ahora],
      );
      return;
    case "crear":
    case "incrementar":
    case "reactivar": {
      const [ejemplo] = operacion.detectados;
      if (!ejemplo) return;
      const categoriaId = idCategoria.get(ejemplo.categoria) ?? idCategoria.get("gramatica");
      if (categoriaId === undefined) throw new Error("Falta la categoría general «gramatica»");
      const errorId = operacion.tipo === "crear" ? randomUUID() : operacion.id;
      const valores = [
        errorId,
        categoriaId,
        CIFRADAS.errorDicho.cifrar(errorId, ejemplo.dicho),
        CIFRADAS.errorCorreccion.cifrar(errorId, ejemplo.correccion),
        CIFRADAS.errorExplicacion.cifrar(errorId, ejemplo.explicacion),
        operacion.detectados.length,
        operacion.ahora,
      ];
      if (operacion.tipo === "crear") {
        await db.query(
          `INSERT INTO errores (id, categoria_id, dicho, correccion, explicacion, veces_visto, primera_vez, ultima_vez, perfil_id, clave_patron)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $8, $9)`,
          [...valores, perfilId, operacion.clavePatron],
        );
      } else {
        // El ejemplo guardado pasa a ser el más reciente: es el que el tutor le recordará.
        await db.query(
          `UPDATE errores SET categoria_id = $2, dicho = $3, correccion = $4, explicacion = $5, veces_visto = veces_visto + $6,
             ultima_vez = $7, sesiones_sin_aparecer = 0, estado = 'activo', superado_en = NULL
           WHERE id = $1`,
          valores,
        );
      }
      for (const d of operacion.detectados) {
        const id = randomUUID();
        await db.query(
          `INSERT INTO apariciones_error (id, error_id, sesion_id, dicho, correccion, explicacion, gravedad, creada_en)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            id,
            errorId,
            sesionId,
            CIFRADAS.aparicionDicho.cifrar(id, d.dicho),
            CIFRADAS.aparicionCorreccion.cifrar(id, d.correccion),
            CIFRADAS.aparicionExplicacion.cifrar(id, d.explicacion),
            d.gravedad,
            operacion.ahora,
          ],
        );
      }
    }
  }
}
