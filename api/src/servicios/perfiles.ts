/**
 * Perfiles de idioma: consultas, conversión a los tipos del contrato (`docs/API.md`), el currículo (ADR 0012) y el
 * contexto que necesitan los prompts (idioma, errores, tarjetas, unidad). Todas las consultas filtran por el usuario de la
 * sesión: un perfil ajeno es, para quien pregunta, un perfil que no existe (404).
 */
import { ordenarUnidades, recomendarSesion, siguienteUnidad, unidadTrasCompletar } from "@nucleo/curriculo";
import { nivelGlobal } from "@nucleo/mcer";
import { compararEvaluaciones, posponerHasta, proximaReevaluacion, reevaluacionPendiente } from "@nucleo/reevaluacion";
import {
  DESTREZAS,
  type ErrorRegistrado,
  type EstadoError,
  type EstadoUnidad,
  type Evaluacion,
  type Modo,
  type NivelMcer,
  type Niveles,
  type Perfil,
  type TipoEvaluacion,
  type UnidadActual,
  type UnidadCurriculo,
  type UnidadResumen,
} from "@nucleo/tipos";
import { CIFRADAS } from "../cifrado.js";
import { enTransaccion, type Pool } from "../db.js";
import type { ErrorContexto, IdiomaContexto, TarjetaContexto, UnidadContexto } from "../dominio/contexto.js";
import { finDelDia, MAX_TARJETAS_CONTEXTO } from "../dominio/contexto.js";
import { ErrorApi } from "../errores.js";

/** Lo que tienen en común el pool y un cliente en una transacción. */
export type Consultor = Pick<Pool, "query">;

export const errorPerfilNoEncontrado = () =>
  new ErrorApi(404, "no_encontrado", "No existe ese perfil de idioma. Vuelve al inicio y elige uno de tus idiomas.");

export type FilaPerfil = {
  id: string;
  idioma_codigo: string;
  modo: Modo;
  nivel_comprension_oral: NivelMcer | null;
  nivel_expresion_oral: NivelMcer | null;
  nivel_lectura: NivelMcer | null;
  nivel_escritura: NivelMcer | null;
  nivel_gramatica: NivelMcer | null;
  nivel_vocabulario: NivelMcer | null;
  unidad_actual_id: string | null;
  /** La unidad actual con su estado (subconsulta: así `FOR UPDATE` sigue bloqueando solo el perfil). */
  unidad_actual: UnidadActual | null;
  fecha_ultima_evaluacion: Date | null;
  /** «Recordármelo en una semana» (ADR 0015). */
  reevaluacion_pospuesta_hasta: Date | null;
  creado_en: Date;
};

export const COLUMNAS_PERFIL = `p.id, p.idioma_codigo, p.modo, p.nivel_comprension_oral, p.nivel_expresion_oral, p.nivel_lectura,
  p.nivel_escritura, p.nivel_gramatica, p.nivel_vocabulario, p.unidad_actual_id, p.fecha_ultima_evaluacion,
  p.reevaluacion_pospuesta_hasta, p.creado_en,
  (SELECT json_build_object('id', u.id, 'clave', u.clave, 'nivel', u.nivel, 'titulo', u.titulo,
            'estado', COALESCE(pc.estado, 'pendiente'))
   FROM unidades_curriculo u
   LEFT JOIN progreso_curriculo pc ON pc.perfil_id = p.id AND pc.unidad_id = u.id
   WHERE u.id = p.unidad_actual_id) AS unidad_actual`;

export function nivelesDe(fila: FilaPerfil): Niveles {
  return Object.fromEntries(DESTREZAS.map((d) => [d, fila[`nivel_${d}`]])) as Niveles;
}

const resumenUnidad = ({ id, clave, nivel, titulo }: UnidadResumen): UnidadResumen => ({ id, clave, nivel, titulo });

/** Lo que, además de la fila, decide cómo se ve un perfil: cada cuántos días toca reevaluarse y qué hora es. */
export type ReglasPerfil = { diasReevaluacion: number; ahora?: Date };

/** Los datos de la reevaluación periódica de una fila (para `reevaluacion.ts` del núcleo). */
export const datosReevaluacion = (fila: FilaPerfil, dias: number) => ({
  fechaUltimaEvaluacion: fila.fecha_ultima_evaluacion,
  pospuestaHasta: fila.reevaluacion_pospuesta_hasta,
  dias,
});

export function aPerfil(fila: FilaPerfil, { diasReevaluacion, ahora = new Date() }: ReglasPerfil): Perfil {
  const niveles = nivelesDe(fila);
  // Sin ninguna evaluación terminada, toca hacer la inicial.
  const evaluacionPendiente = fila.fecha_ultima_evaluacion === null;
  const datos = datosReevaluacion(fila, diasReevaluacion);
  const pendiente = reevaluacionPendiente(datos, ahora);
  const unidadActual = fila.unidad_actual;
  const tipo = recomendarSesion({
    modo: fila.modo,
    evaluacionPendiente,
    reevaluacionPendiente: pendiente,
    estadoUnidadActual: unidadActual?.estado ?? null,
  });
  return {
    id: fila.id,
    idioma: fila.idioma_codigo,
    modo: fila.modo,
    niveles,
    nivelGlobal: nivelGlobal(niveles),
    fechaUltimaEvaluacion: fila.fecha_ultima_evaluacion?.toISOString() ?? null,
    evaluacionPendiente,
    reevaluacionPendiente: pendiente,
    proximaReevaluacion: proximaReevaluacion(datos)?.toISOString() ?? null,
    unidadActual,
    sesionRecomendada: { tipo, unidad: tipo === "leccion" && unidadActual ? resumenUnidad(unidadActual) : null },
    creadoEn: fila.creado_en.toISOString(),
  };
}

/** El perfil si es del usuario; si no, 404. Con `bloquear`, `FOR UPDATE` (dentro de una transacción). */
export async function buscarPerfil(db: Consultor, usuarioId: string, perfilId: string, bloquear = false): Promise<FilaPerfil> {
  const { rows } = await db.query<FilaPerfil>(
    `SELECT ${COLUMNAS_PERFIL} FROM perfiles_idioma p WHERE p.id = $1 AND p.usuario_id = $2${bloquear ? " FOR UPDATE" : ""}`,
    [perfilId, usuarioId],
  );
  const fila = rows[0];
  if (!fila) throw errorPerfilNoEncontrado();
  return fila;
}

export async function listarPerfiles(db: Consultor, usuarioId: string, reglas: ReglasPerfil): Promise<Perfil[]> {
  const { rows } = await db.query<FilaPerfil>(
    `SELECT ${COLUMNAS_PERFIL} FROM perfiles_idioma p WHERE p.usuario_id = $1 ORDER BY p.creado_en`,
    [usuarioId],
  );
  return rows.map((fila) => aPerfil(fila, reglas));
}

// ---------------------------------------------------------------------------------------------------------
// Reevaluación periódica (ADR 0015)
// ---------------------------------------------------------------------------------------------------------

const fechaLegible = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "long", timeZone: "UTC" });

/**
 * «Recordármelo en una semana»: la reevaluación deja de tocar hasta dentro de `DIAS_POSPONER_REEVALUACION` días.
 * Si ya estaba pospuesta, no cambia nada (un doble clic no la aplaza dos semanas). `409 evaluacion_pendiente` sin
 * ninguna evaluación y `409 reevaluacion_no_pendiente` si aún no toca.
 */
export async function posponerReevaluacion(pool: Pool, usuarioId: string, perfilId: string, reglas: ReglasPerfil): Promise<FilaPerfil> {
  const ahora = reglas.ahora ?? new Date();
  return enTransaccion(pool, async (cliente) => {
    const perfil = await buscarPerfil(cliente, usuarioId, perfilId, true);
    if (perfil.fecha_ultima_evaluacion === null) {
      throw new ErrorApi(409, "evaluacion_pendiente", "Todavía no has hecho la evaluación inicial: hazla primero para saber tu nivel.");
    }
    if (perfil.reevaluacion_pospuesta_hasta && perfil.reevaluacion_pospuesta_hasta > ahora) return perfil;
    const datos = datosReevaluacion(perfil, reglas.diasReevaluacion);
    if (!reevaluacionPendiente(datos, ahora)) {
      const proxima = proximaReevaluacion(datos);
      throw new ErrorApi(
        409,
        "reevaluacion_no_pendiente",
        `Aún no toca reevaluarte${proxima ? `: la próxima es el ${fechaLegible.format(proxima)}` : ""}. Si quieres, puedes hacerla antes desde tu perfil.`,
      );
    }
    await cliente.query("UPDATE perfiles_idioma SET reevaluacion_pospuesta_hasta = $2 WHERE id = $1", [perfil.id, posponerHasta(ahora)]);
    return buscarPerfil(cliente, usuarioId, perfil.id);
  });
}

// ---------------------------------------------------------------------------------------------------------
// Crear
// ---------------------------------------------------------------------------------------------------------

type FilaUnidad = { id: string; clave: string; nivel: NivelMcer; orden: number; titulo: string };

/**
 * Crea el perfil y su progreso en el currículo: la primera unidad, `en_curso` y como `unidad_actual_id`. Lanza
 * `400` si el idioma no existe o no está activo y `409 perfil_existente` si ya hay un perfil de ese idioma.
 * Debe llamarse dentro de una transacción.
 */
export async function crearPerfil(db: Consultor, usuarioId: string, idioma: string, modo: Modo | undefined): Promise<FilaPerfil> {
  const { rows: idiomas } = await db.query<{ modo_por_defecto: Modo }>(
    "SELECT modo_por_defecto FROM idiomas WHERE codigo = $1 AND activo",
    [idioma],
  );
  const datosIdioma = idiomas[0];
  if (!datosIdioma) {
    throw new ErrorApi(400, "datos_invalidos", "Hay datos que no son válidos. Revisa los campos marcados.", {
      idioma: "Ese idioma no existe o no está disponible. Elige uno de la lista.",
    });
  }
  const { rows } = await db.query<FilaPerfil>(
    `INSERT INTO perfiles_idioma AS p (usuario_id, idioma_codigo, modo) VALUES ($1, $2, $3)
     ON CONFLICT (usuario_id, idioma_codigo) DO NOTHING
     RETURNING ${COLUMNAS_PERFIL}`,
    [usuarioId, idioma, modo ?? datosIdioma.modo_por_defecto],
  );
  const perfil = rows[0];
  if (!perfil) {
    throw new ErrorApi(409, "perfil_existente", "Ya tienes un perfil de este idioma. Ábrelo desde el inicio para seguir donde lo dejaste.");
  }

  const { rows: unidades } = await db.query<FilaUnidad>(
    "SELECT id, clave, nivel, orden, titulo FROM unidades_curriculo WHERE idioma_codigo = $1",
    [idioma],
  );
  const primera = siguienteUnidad(unidades, { completadas: [] });
  if (!primera) return perfil;
  await db.query("INSERT INTO progreso_curriculo (perfil_id, unidad_id, estado) VALUES ($1, $2, 'en_curso')", [perfil.id, primera.id]);
  await db.query("UPDATE perfiles_idioma SET unidad_actual_id = $2 WHERE id = $1", [perfil.id, primera.id]);
  return buscarPerfil(db, usuarioId, perfil.id);
}

// ---------------------------------------------------------------------------------------------------------
// Currículo (ADR 0012)
// ---------------------------------------------------------------------------------------------------------

type FilaUnidadCurriculo = FilaUnidad & { objetivos: string[]; estado: EstadoUnidad };

/** Las unidades del idioma del perfil, en orden, con su estado (sin progreso guardado, `pendiente`). */
export async function listarCurriculo(db: Consultor, perfil: Pick<FilaPerfil, "id" | "idioma_codigo">): Promise<UnidadCurriculo[]> {
  const { rows } = await db.query<FilaUnidadCurriculo>(
    `SELECT u.id, u.clave, u.nivel, u.orden, u.titulo, u.objetivos, COALESCE(pc.estado, 'pendiente') AS estado
     FROM unidades_curriculo u
     LEFT JOIN progreso_curriculo pc ON pc.perfil_id = $1 AND pc.unidad_id = u.id
     WHERE u.idioma_codigo = $2`,
    [perfil.id, perfil.idioma_codigo],
  );
  // El mismo orden que usa el núcleo para elegir la siguiente.
  return ordenarUnidades(rows).map((u) => ({
    id: u.id,
    clave: u.clave,
    nivel: u.nivel,
    orden: u.orden,
    titulo: u.titulo,
    objetivos: u.objetivos,
    estado: u.estado,
  }));
}

/**
 * Hace de `unidadId` la unidad actual del perfil. La que estaba en curso vuelve a `pendiente` (una sola en curso
 * por perfil); la elegida pasa a `en_curso`, salvo que ya estuviera completada: entonces sigue `completada` (repasarla
 * no borra el progreso) y, al terminar una lección suya con los objetivos cumplidos, se pasa a la siguiente
 * pendiente. 400 si la unidad no es del idioma del perfil.
 */
export async function elegirUnidad(pool: Pool, usuarioId: string, perfilId: string, unidadId: string): Promise<FilaPerfil> {
  return enTransaccion(pool, async (cliente) => {
    const perfil = await buscarPerfil(cliente, usuarioId, perfilId, true);
    const { rows } = await cliente.query("SELECT 1 FROM unidades_curriculo WHERE id = $1 AND idioma_codigo = $2", [unidadId, perfil.idioma_codigo]);
    if (!rows.length) {
      throw new ErrorApi(400, "datos_invalidos", "Hay datos que no son válidos. Revisa los campos marcados.", {
        unidadId: "Esa unidad no es del currículo de este idioma. Elige una de la lista.",
      });
    }
    await ponerEnCurso(cliente, perfil.id, unidadId);
    return buscarPerfil(cliente, usuarioId, perfil.id);
  });
}

/**
 * `unidadId` pasa a ser la actual del perfil y la única `en_curso` (si ya estaba completada, sigue completada).
 * Dentro de una transacción con el perfil bloqueado.
 */
async function ponerEnCurso(db: Consultor, perfilId: string, unidadId: string): Promise<void> {
  await db.query(
    `UPDATE progreso_curriculo SET estado = 'pendiente', actualizado_en = now()
     WHERE perfil_id = $1 AND estado = 'en_curso' AND unidad_id <> $2`,
    [perfilId, unidadId],
  );
  await db.query(
    `INSERT INTO progreso_curriculo AS pc (perfil_id, unidad_id, estado) VALUES ($1, $2, 'en_curso')
     ON CONFLICT (perfil_id, unidad_id) DO UPDATE SET estado = 'en_curso', actualizado_en = now()
     WHERE pc.estado = 'pendiente'`,
    [perfilId, unidadId],
  );
  await db.query("UPDATE perfiles_idioma SET unidad_actual_id = $2 WHERE id = $1", [perfilId, unidadId]);
}

/**
 * Lo que una lección analizada cambia en el currículo. Si se cumplieron los objetivos, la unidad pasa a
 * `completada` y, si era la actual del perfil, la siguiente (`unidadTrasCompletar` del núcleo) pasa a `en_curso` y
 * a ser la actual; si no queda ninguna, la actual se queda como está (completada). Si no se cumplieron, no cambia
 * nada. Devuelve el id de la unidad en curso tras la lección (`null` si el perfil no tiene o si ya no queda ninguna
 * por hacer).
 *
 * Dentro de la transacción del análisis y con el perfil bloqueado (`FOR UPDATE`), para que dos lecciones o un
 * cambio de unidad a mano no se pisen.
 */
export async function aplicarLeccion(db: Consultor, perfil: FilaPerfil, unidadId: string | null, cumplidos: boolean): Promise<string | null> {
  if (!cumplidos || !unidadId) return perfil.unidad_actual_id;
  await db.query(
    `INSERT INTO progreso_curriculo (perfil_id, unidad_id, estado) VALUES ($1, $2, 'completada')
     ON CONFLICT (perfil_id, unidad_id) DO UPDATE SET estado = 'completada', actualizado_en = now()`,
    [perfil.id, unidadId],
  );
  if (perfil.unidad_actual_id !== null && perfil.unidad_actual_id !== unidadId) return perfil.unidad_actual_id;

  const { rows } = await db.query<FilaUnidad & { estado: EstadoUnidad }>(
    `SELECT u.id, u.clave, u.nivel, u.orden, u.titulo, COALESCE(pc.estado, 'pendiente') AS estado
     FROM unidades_curriculo u
     LEFT JOIN progreso_curriculo pc ON pc.perfil_id = $1 AND pc.unidad_id = u.id
     WHERE u.idioma_codigo = $2`,
    [perfil.id, perfil.idioma_codigo],
  );
  const siguiente = unidadTrasCompletar(rows, {
    completadas: rows.filter((u) => u.estado === "completada").map((u) => u.clave),
    nivel: nivelGlobal(nivelesDe(perfil)),
  });
  // Sin ninguna pendiente, la actual se queda (completada) y no hay «siguiente».
  if (!siguiente) return null;
  await ponerEnCurso(db, perfil.id, siguiente.id);
  return siguiente.id;
}

/**
 * Tras la evaluación inicial, coloca la unidad actual en el nivel medido: la primera sin completar desde el nivel
 * global (`unidadTrasCompletar`). Solo si el perfil aún no ha completado ninguna unidad; si ya avanzó por el
 * currículo, no se toca. Sin esto, alguien evaluado en B1 empezaría por la primera lección de A1 (ADR 0012).
 * Dentro de la transacción que guarda la evaluación.
 */
export async function alinearUnidadConNivel(db: Consultor, perfilId: string, idioma: string, niveles: Niveles): Promise<void> {
  const { rows } = await db.query<FilaUnidad & { estado: EstadoUnidad }>(
    `SELECT u.id, u.clave, u.nivel, u.orden, u.titulo, COALESCE(pc.estado, 'pendiente') AS estado
     FROM unidades_curriculo u
     LEFT JOIN progreso_curriculo pc ON pc.perfil_id = $1 AND pc.unidad_id = u.id
     WHERE u.idioma_codigo = $2`,
    [perfilId, idioma],
  );
  if (rows.some((u) => u.estado === "completada")) return;
  const destino = unidadTrasCompletar(rows, { completadas: [], nivel: nivelGlobal(niveles) });
  if (!destino || destino.estado === "en_curso") return;
  await ponerEnCurso(db, perfilId, destino.id);
}

/** Nombre y nivel de unas unidades por su id (las que ya no existen no aparecen). */
export async function unidadesPorId(db: Consultor, ids: readonly (string | null)[]): Promise<Map<string, UnidadResumen>> {
  const validos = [...new Set(ids.filter((id): id is string => id !== null))];
  if (!validos.length) return new Map();
  const { rows } = await db.query<UnidadResumen>("SELECT id, clave, nivel, titulo FROM unidades_curriculo WHERE id = ANY($1::uuid[])", [validos]);
  return new Map(rows.map((u) => [u.id, u]));
}

// ---------------------------------------------------------------------------------------------------------
// Errores, tarjetas, evaluaciones
// ---------------------------------------------------------------------------------------------------------

type FilaError = {
  id: string;
  categoria: string;
  clave_patron: string;
  dicho: string;
  correccion: string;
  explicacion: string;
  veces_visto: number;
  sesiones_sin_aparecer: number;
  primera_vez: Date;
  ultima_vez: Date;
  estado: EstadoError;
};

const CONSULTA_ERRORES = `
  SELECT e.id, c.clave AS categoria, e.clave_patron, e.dicho, e.correccion, e.explicacion, e.veces_visto,
         e.sesiones_sin_aparecer, e.primera_vez, e.ultima_vez, e.estado
  FROM errores e JOIN categorias_error c ON c.id = e.categoria_id
  WHERE e.perfil_id = $1`;

const aErrorRegistrado = (f: FilaError): ErrorRegistrado => ({
  id: f.id,
  categoria: f.categoria,
  clavePatron: f.clave_patron,
  dicho: CIFRADAS.errorDicho.descifrar(f.id, f.dicho),
  correccion: CIFRADAS.errorCorreccion.descifrar(f.id, f.correccion),
  explicacion: CIFRADAS.errorExplicacion.descifrar(f.id, f.explicacion),
  vecesVisto: f.veces_visto,
  primeraVez: f.primera_vez.toISOString(),
  ultimaVez: f.ultima_vez.toISOString(),
  estado: f.estado,
});

/** Errores del perfil, los más vistos primero. `limite` para los frecuentes del detalle del perfil. */
export async function listarErrores(db: Consultor, perfilId: string, estado?: EstadoError, limite?: number): Promise<ErrorRegistrado[]> {
  const { rows } = await db.query<FilaError>(
    `${CONSULTA_ERRORES} AND ($2::text IS NULL OR e.estado = $2)
     ORDER BY e.veces_visto DESC, e.ultima_vez DESC, e.clave_patron
     LIMIT $3`,
    [perfilId, estado ?? null, limite ?? null],
  );
  return rows.map(aErrorRegistrado);
}

/** Errores activos con lo que necesita el contexto de los prompts (descifrados). */
export async function erroresActivosContexto(db: Consultor, perfilId: string): Promise<ErrorContexto[]> {
  const { rows } = await db.query<FilaError>(`${CONSULTA_ERRORES} AND e.estado = 'activo'`, [perfilId]);
  return rows.map((f) => ({
    clavePatron: f.clave_patron,
    dicho: CIFRADAS.errorDicho.descifrar(f.id, f.dicho),
    correccion: CIFRADAS.errorCorreccion.descifrar(f.id, f.correccion),
    vecesVisto: f.veces_visto,
    ultimaVez: f.ultima_vez,
  }));
}

/** Tarjetas que vencen hoy (o antes), para el tutor. */
export async function tarjetasPendientes(db: Consultor, perfilId: string, ahora: Date): Promise<TarjetaContexto[]> {
  const { rows } = await db.query<TarjetaContexto>(
    `SELECT expresion, traduccion, vence FROM tarjetas_vocabulario
     WHERE perfil_id = $1 AND vence < $2 ORDER BY vence LIMIT $3`,
    [perfilId, finDelDia(ahora), MAX_TARJETAS_CONTEXTO],
  );
  return rows;
}

export type FilaEvaluacion = {
  id: string;
  tipo: TipoEvaluacion;
  niveles: Niveles;
  justificacion: string;
  /** Solo en las reevaluaciones desde la fase 4 (ADR 0015), con su comentario cifrado. */
  niveles_anteriores: Niveles | null;
  comentario_cambios: string | null;
  creada_en: Date;
};

export const aEvaluacion = (f: FilaEvaluacion): Evaluacion => ({
  id: f.id,
  tipo: f.tipo,
  niveles: f.niveles,
  justificacion: CIFRADAS.justificacion.descifrar(f.id, f.justificacion),
  comparacion:
    f.niveles_anteriores && f.comentario_cambios !== null
      ? { ...compararEvaluaciones(f.niveles_anteriores, f.niveles), comentario: CIFRADAS.comentarioCambios.descifrar(f.id, f.comentario_cambios) }
      : null,
  creadaEn: f.creada_en.toISOString(),
});

export const COLUMNAS_EVALUACION = "id, tipo, niveles, justificacion, niveles_anteriores, comentario_cambios, creada_en";

export async function listarEvaluaciones(db: Consultor, perfilId: string): Promise<Evaluacion[]> {
  const { rows } = await db.query<FilaEvaluacion>(
    `SELECT ${COLUMNAS_EVALUACION} FROM evaluaciones WHERE perfil_id = $1 ORDER BY creada_en DESC`,
    [perfilId],
  );
  return rows.map(aEvaluacion);
}

export async function evaluacionDeSesion(db: Consultor, sesionId: string): Promise<Evaluacion | null> {
  const { rows } = await db.query<FilaEvaluacion>(`SELECT ${COLUMNAS_EVALUACION} FROM evaluaciones WHERE sesion_id = $1`, [sesionId]);
  return rows[0] ? aEvaluacion(rows[0]) : null;
}

/** Inicial si el perfil aún no tiene ninguna evaluación terminada. */
export async function tipoEvaluacion(db: Consultor, perfilId: string): Promise<TipoEvaluacion> {
  const { rows } = await db.query("SELECT 1 FROM evaluaciones WHERE perfil_id = $1 LIMIT 1", [perfilId]);
  return rows.length ? "reevaluacion" : "inicial";
}

// ---------------------------------------------------------------------------------------------------------
// Idioma y unidad
// ---------------------------------------------------------------------------------------------------------

type ConfigIdioma = { explicacionesEnEspanol?: Partial<Record<NivelMcer, number>> };

export async function idiomaContexto(db: Consultor, codigo: string): Promise<IdiomaContexto> {
  const { rows } = await db.query<{ codigo: string; nombre: string; config: ConfigIdioma }>(
    "SELECT codigo, nombre, config FROM idiomas WHERE codigo = $1",
    [codigo],
  );
  const fila = rows[0];
  if (!fila) throw new Error(`El idioma ${codigo} no está en la base de datos`);
  return { codigo: fila.codigo, nombre: fila.nombre, explicacionesEnEspanol: fila.config.explicacionesEnEspanol };
}

export async function unidadContexto(db: Consultor, unidadId: string | null): Promise<UnidadContexto | null> {
  if (!unidadId) return null;
  const { rows } = await db.query<UnidadContexto>(
    "SELECT titulo, nivel, objetivos, contenido FROM unidades_curriculo WHERE id = $1",
    [unidadId],
  );
  return rows[0] ?? null;
}

/** Categorías válidas para el idioma (generales y propias), con su id: las propias tienen prioridad. */
export async function categoriasDeIdioma(db: Consultor, codigo: string): Promise<{ id: number; clave: string; nombre: string }[]> {
  const { rows } = await db.query<{ id: number; clave: string; nombre: string }>(
    `SELECT DISTINCT ON (clave) id, clave, nombre FROM categorias_error
     WHERE idioma_codigo IS NULL OR idioma_codigo = $1
     ORDER BY clave, idioma_codigo NULLS LAST`,
    [codigo],
  );
  return rows;
}
