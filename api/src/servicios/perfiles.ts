/**
 * Perfiles de idioma: consultas, conversión a los tipos del contrato (`docs/API.md`) y el contexto que
 * necesitan los prompts (idioma, errores, tarjetas, unidad). Todas las consultas filtran por el usuario de la
 * sesión: un perfil ajeno es, para quien pregunta, un perfil que no existe (404).
 */
import { siguienteUnidad } from "@nucleo/curriculo";
import { nivelGlobal } from "@nucleo/mcer";
import {
  DESTREZAS,
  type ErrorRegistrado,
  type EstadoError,
  type Evaluacion,
  type Modo,
  type NivelMcer,
  type Niveles,
  type Perfil,
  type TipoEvaluacion,
} from "@nucleo/tipos";
import { descifrar } from "../cifrado.js";
import type { Pool } from "../db.js";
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
  fecha_ultima_evaluacion: Date | null;
  creado_en: Date;
};

export const COLUMNAS_PERFIL = `p.id, p.idioma_codigo, p.modo, p.nivel_comprension_oral, p.nivel_expresion_oral, p.nivel_lectura,
  p.nivel_escritura, p.nivel_gramatica, p.nivel_vocabulario, p.unidad_actual_id, p.fecha_ultima_evaluacion, p.creado_en`;

export function nivelesDe(fila: FilaPerfil): Niveles {
  return Object.fromEntries(DESTREZAS.map((d) => [d, fila[`nivel_${d}`]])) as Niveles;
}

export function aPerfil(fila: FilaPerfil): Perfil {
  const niveles = nivelesDe(fila);
  return {
    id: fila.id,
    idioma: fila.idioma_codigo,
    modo: fila.modo,
    niveles,
    nivelGlobal: nivelGlobal(niveles),
    fechaUltimaEvaluacion: fila.fecha_ultima_evaluacion?.toISOString() ?? null,
    // Sin ninguna evaluación terminada, toca hacer la inicial.
    evaluacionPendiente: fila.fecha_ultima_evaluacion === null,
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

export async function listarPerfiles(db: Consultor, usuarioId: string): Promise<Perfil[]> {
  const { rows } = await db.query<FilaPerfil>(
    `SELECT ${COLUMNAS_PERFIL} FROM perfiles_idioma p WHERE p.usuario_id = $1 ORDER BY p.creado_en`,
    [usuarioId],
  );
  return rows.map(aPerfil);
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
  if (primera) {
    await db.query("INSERT INTO progreso_curriculo (perfil_id, unidad_id, estado) VALUES ($1, $2, 'en_curso')", [perfil.id, primera.id]);
    await db.query("UPDATE perfiles_idioma SET unidad_actual_id = $2 WHERE id = $1", [perfil.id, primera.id]);
    perfil.unidad_actual_id = primera.id;
  }
  return perfil;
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
  dicho: descifrar(f.dicho),
  correccion: descifrar(f.correccion),
  explicacion: f.explicacion,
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
    dicho: descifrar(f.dicho),
    correccion: descifrar(f.correccion),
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

export async function contarVocabularioPendiente(db: Consultor, perfilId: string): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM tarjetas_vocabulario WHERE perfil_id = $1 AND vence <= now()",
    [perfilId],
  );
  return rows[0]?.n ?? 0;
}

type FilaEvaluacion = { id: string; tipo: TipoEvaluacion; niveles: Niveles; justificacion: string; creada_en: Date };

export const aEvaluacion = (f: FilaEvaluacion): Evaluacion => ({
  id: f.id,
  tipo: f.tipo,
  niveles: f.niveles,
  justificacion: descifrar(f.justificacion),
  creadaEn: f.creada_en.toISOString(),
});

export const COLUMNAS_EVALUACION = "id, tipo, niveles, justificacion, creada_en";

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
