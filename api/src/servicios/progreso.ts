/**
 * Panel de progreso de un perfil (`GET /api/perfiles/:id/progreso`) y racha de días (también en `GET
 * /api/perfiles` y en el detalle). Todo se calcula en SQL con columnas en claro: nada de lo cifrado (ADR 0003)
 * hace falta para contar.
 *
 * Los días son de calendario en la zona del usuario (`zona`, ya validada en la ruta): una sesión cuenta en el día
 * en que empezó, en esa zona. Solo cuentan las sesiones `analizada` (terminadas y con su análisis o evaluación).
 * `ahora` lo pone la API (y las pruebas), para que todas las consultas usen el mismo reloj.
 */
import { ESTADOS_TARJETA, type EstadoTarjeta } from "@nucleo/fsrs";
import { nivelGlobal } from "@nucleo/mcer";
import {
  DIAS_ACTIVIDAD,
  MAX_CATEGORIAS_PROGRESO,
  MAX_SUPERADOS_RECIENTES,
  NOTA_ACIERTO,
  type CategoriaProgreso,
  type Dia,
  type DiaActividad,
  type DiaRepasos,
  type ErrorSuperado,
  type Progreso,
  type PuntoNivel,
  type Racha,
  type SemanaErrores,
} from "@nucleo/progreso";
import type { Niveles, TipoEvaluacion } from "@nucleo/tipos";
import { ErrorApi, errorDatosInvalidos } from "../errores.js";
import { MENSAJE_ZONA } from "../dominio/zona.js";
import type { Consultor } from "./perfiles.js";

export const RACHA_VACIA: Readonly<Racha> = { actual: 0, maxima: 0, hoy: false, ultimoDia: null };

/** PostgreSQL no conoce la zona (`22023`): la de Node y la suya casi siempre coinciden, pero no siempre. */
function errorZona(error: unknown): never {
  if ((error as { code?: unknown } | null)?.code === "22023") throw errorDatosInvalidos({ zona: MENSAJE_ZONA });
  throw error;
}

/**
 * Racha de cada perfil: islas de días seguidos con sesión (`día − número de fila` es constante dentro de una isla).
 * La actual es la isla que acaba hoy o ayer. Los perfiles sin sesiones analizadas no salen en el mapa.
 */
export async function rachasDePerfiles(db: Consultor, perfilIds: readonly string[], zona: string, ahora: Date): Promise<Map<string, Racha>> {
  if (!perfilIds.length) return new Map();
  const { rows } = await db
    .query<{ perfil_id: string; actual: number; maxima: number; hoy: boolean; ultimo_dia: Dia }>(
      `WITH hoy AS (SELECT ($3::timestamptz AT TIME ZONE $2)::date AS d),
       dias AS (
         SELECT DISTINCT s.perfil_id, (s.iniciada_en AT TIME ZONE $2)::date AS dia
         FROM sesiones s WHERE s.perfil_id = ANY($1::uuid[]) AND s.estado = 'analizada' AND s.iniciada_en <= $3
       ),
       islas AS (
         SELECT perfil_id, max(dia) AS fin, count(*)::int AS largo
         FROM (SELECT perfil_id, dia, dia - (row_number() OVER (PARTITION BY perfil_id ORDER BY dia))::int AS grupo FROM dias) g
         GROUP BY perfil_id, grupo
       )
       SELECT i.perfil_id, max(i.largo)::int AS maxima,
              COALESCE(max(i.largo) FILTER (WHERE i.fin >= hoy.d - 1), 0)::int AS actual,
              bool_or(i.fin = hoy.d) AS hoy,
              to_char(max(i.fin), 'YYYY-MM-DD') AS ultimo_dia
       FROM islas i CROSS JOIN hoy
       GROUP BY i.perfil_id`,
      [perfilIds, zona, ahora],
    )
    .catch(errorZona);
  return new Map(rows.map((f) => [f.perfil_id, { actual: f.actual, maxima: f.maxima, hoy: f.hoy, ultimoDia: f.ultimo_dia }]));
}

export async function rachaDePerfil(db: Consultor, perfilId: string, zona: string, ahora: Date): Promise<Racha> {
  return (await rachasDePerfiles(db, [perfilId], zona, ahora)).get(perfilId) ?? { ...RACHA_VACIA };
}

type Marco = {
  /** Hoy en la zona. */
  hoy: Dia;
  /** Primer día de los últimos `DIAS_ACTIVIDAD`, como instante (medianoche en la zona). */
  inicioActividad: Date;
  /** Inicio del periodo (`desde` a medianoche en la zona) o `null`. */
  inicioPeriodo: Date | null;
  /** Lunes de la primera semana de la serie de errores: la de `desde` o la de la creación del perfil, la posterior. */
  primeraSemana: Dia;
};

/** Los días e instantes de referencia; también comprueba que PostgreSQL conoce la zona. */
async function marco(db: Consultor, perfilId: string, zona: string, ahora: Date, desde: Dia | null): Promise<Marco> {
  const { rows } = await db
    .query<{ hoy: Dia; inicio_actividad: Date; inicio_periodo: Date | null; primera_semana: Dia }>(
      `WITH base AS (
         SELECT ($2::timestamptz AT TIME ZONE $1)::date AS hoy,
                (p.creado_en AT TIME ZONE $1)::date AS creado
         FROM perfiles_idioma p WHERE p.id = $4
       )
       SELECT to_char(hoy, 'YYYY-MM-DD') AS hoy,
              ((hoy - $5::int + 1)::timestamp AT TIME ZONE $1) AS inicio_actividad,
              ($3::date::timestamp AT TIME ZONE $1) AS inicio_periodo,
              to_char(date_trunc('week', LEAST(hoy, GREATEST(creado, COALESCE($3::date, creado)))::timestamp), 'YYYY-MM-DD') AS primera_semana
       FROM base`,
      [zona, ahora, desde, perfilId, DIAS_ACTIVIDAD],
    )
    .catch(errorZona);
  const fila = rows[0];
  if (!fila) throw new ErrorApi(404, "no_encontrado", "No existe ese perfil de idioma. Vuelve al inicio y elige uno de tus idiomas.");
  return { hoy: fila.hoy, inicioActividad: fila.inicio_actividad, inicioPeriodo: fila.inicio_periodo, primeraSemana: fila.primera_semana };
}

async function actividad(db: Consultor, perfilId: string, zona: string, ahora: Date, m: Marco): Promise<Omit<Progreso["actividad"], "racha">> {
  const [{ rows: dias }, { rows: totales }] = await Promise.all([
    db.query<DiaActividad>(
      `WITH por_dia AS (
         SELECT (s.iniciada_en AT TIME ZONE $2)::date AS dia, count(*)::int AS sesiones, sum(COALESCE(s.duracion_segundos, 0)) AS segundos
         FROM sesiones s
         WHERE s.perfil_id = $1 AND s.estado = 'analizada' AND s.iniciada_en >= $3 AND s.iniciada_en <= $4
         GROUP BY 1
       )
       SELECT to_char(g.dia, 'YYYY-MM-DD') AS dia, COALESCE(p.sesiones, 0)::int AS sesiones,
              COALESCE(round(p.segundos / 60.0), 0)::int AS minutos
       FROM (SELECT $5::date - n AS dia FROM generate_series($6::int - 1, 0, -1) AS n) g
       LEFT JOIN por_dia p ON p.dia = g.dia
       ORDER BY g.dia`,
      [perfilId, zona, m.inicioActividad, ahora, m.hoy, DIAS_ACTIVIDAD],
    ),
    db.query<{ sesiones: number; minutos: number }>(
      `SELECT count(*)::int AS sesiones, COALESCE(round(sum(COALESCE(duracion_segundos, 0)) / 60.0), 0)::int AS minutos
       FROM sesiones WHERE perfil_id = $1 AND estado = 'analizada'`,
      [perfilId],
    ),
  ]);
  return { totalSesiones: totales[0]?.sesiones ?? 0, totalMinutos: totales[0]?.minutos ?? 0, dias };
}

/**
 * Evaluaciones del periodo y, si hay periodo, la última anterior: el nivel del que se partía. La web la pinta en el
 * borde izquierdo.
 */
async function niveles(db: Consultor, perfilId: string, inicio: Date | null): Promise<PuntoNivel[]> {
  const { rows } = await db.query<{ creada_en: Date; tipo: TipoEvaluacion; niveles: Niveles }>(
    `(SELECT creada_en, tipo, niveles FROM evaluaciones
      WHERE perfil_id = $1 AND $2::timestamptz IS NOT NULL AND creada_en < $2
      ORDER BY creada_en DESC LIMIT 1)
     UNION ALL
     (SELECT creada_en, tipo, niveles FROM evaluaciones
      WHERE perfil_id = $1 AND ($2::timestamptz IS NULL OR creada_en >= $2))
     ORDER BY creada_en`,
    [perfilId, inicio],
  );
  return rows.map((f) => ({ fecha: f.creada_en.toISOString(), tipo: f.tipo, niveles: f.niveles, global: nivelGlobal(f.niveles) }));
}

/**
 * Errores. La serie semanal sale del estado actual de cada error (`primera_vez`, `estado`, `superado_en`): un error
 * que se superó y luego volvió cuenta como activo desde su primera vez, porque al volver se borra `superado_en`.
 * Es una aproximación honesta del historial sin guardar cada cambio de estado.
 */
async function errores(db: Consultor, perfilId: string, zona: string, ahora: Date, m: Marco): Promise<Progreso["errores"]> {
  const [{ rows: ahoraMismo }, { rows: semanas }, { rows: categorias }, { rows: superados }] = await Promise.all([
    db.query<{ activos: number; superados: number }>(
      `SELECT count(*) FILTER (WHERE estado = 'activo')::int AS activos, count(*) FILTER (WHERE estado = 'superado')::int AS superados
       FROM errores WHERE perfil_id = $1`,
      [perfilId],
    ),
    db.query<SemanaErrores>(
      `WITH semanas AS (
         SELECT s::date AS semana, LEAST($4::timestamptz, ((s::date + 7)::timestamp AT TIME ZONE $2)) AS fin
         FROM generate_series($3::date::timestamp, date_trunc('week', $5::date::timestamp), interval '1 week') AS s
       )
       SELECT to_char(w.semana, 'YYYY-MM-DD') AS semana,
              count(e.id) FILTER (WHERE e.primera_vez < w.fin AND NOT (e.estado = 'superado' AND e.superado_en < w.fin))::int AS activos,
              count(e.id) FILTER (WHERE e.estado = 'superado' AND e.superado_en < w.fin)::int AS superados
       FROM semanas w LEFT JOIN errores e ON e.perfil_id = $1
       GROUP BY w.semana ORDER BY w.semana`,
      [perfilId, zona, m.primeraSemana, ahora, m.hoy],
    ),
    db.query<CategoriaProgreso>(
      `SELECT c.clave AS categoria, count(*)::int AS apariciones, count(DISTINCT e.id)::int AS errores
       FROM errores e
       JOIN apariciones_error a ON a.error_id = e.id
       JOIN categorias_error c ON c.id = e.categoria_id
       WHERE e.perfil_id = $1 AND ($2::timestamptz IS NULL OR a.creada_en >= $2)
       GROUP BY c.clave
       ORDER BY apariciones DESC, errores DESC, c.clave
       LIMIT $3`,
      [perfilId, m.inicioPeriodo, MAX_CATEGORIAS_PROGRESO],
    ),
    db.query<{ id: string; clave_patron: string; categoria: string; veces_visto: number; superado_en: Date }>(
      `SELECT e.id, e.clave_patron, c.clave AS categoria, e.veces_visto, e.superado_en
       FROM errores e JOIN categorias_error c ON c.id = e.categoria_id
       WHERE e.perfil_id = $1 AND e.estado = 'superado' AND ($2::timestamptz IS NULL OR e.superado_en >= $2)
       ORDER BY e.superado_en DESC, e.clave_patron
       LIMIT $3`,
      [perfilId, m.inicioPeriodo, MAX_SUPERADOS_RECIENTES],
    ),
  ]);
  const superadosRecientes: ErrorSuperado[] = superados.map((f) => ({
    id: f.id,
    clavePatron: f.clave_patron,
    categoria: f.categoria,
    vecesVisto: f.veces_visto,
    superadoEn: f.superado_en.toISOString(),
  }));
  return { activos: ahoraMismo[0]?.activos ?? 0, superados: ahoraMismo[0]?.superados ?? 0, semanas, categorias, superadosRecientes };
}

/** Vocabulario. Los repasos de una tarjeta borrada se borran con ella, así que no cuentan. */
async function vocabulario(db: Consultor, perfilId: string, zona: string, ahora: Date, m: Marco): Promise<Progreso["vocabulario"]> {
  const [{ rows: estados }, { rows: periodo }, { rows: repasosPorDia }] = await Promise.all([
    db.query<{ estado: EstadoTarjeta; n: number }>(
      "SELECT estado, count(*)::int AS n FROM tarjetas_vocabulario WHERE perfil_id = $1 GROUP BY estado",
      [perfilId],
    ),
    db.query<{ repasos: number; aciertos: number }>(
      `SELECT count(*)::int AS repasos, count(*) FILTER (WHERE r.nota >= $3)::int AS aciertos
       FROM repasos_tarjeta r JOIN tarjetas_vocabulario t ON t.id = r.tarjeta_id
       WHERE t.perfil_id = $1 AND ($2::timestamptz IS NULL OR r.repasada_en >= $2)`,
      [perfilId, m.inicioPeriodo, NOTA_ACIERTO],
    ),
    db.query<DiaRepasos>(
      `WITH por_dia AS (
         SELECT (r.repasada_en AT TIME ZONE $2)::date AS dia, count(*)::int AS repasos, count(*) FILTER (WHERE r.nota >= $7)::int AS aciertos
         FROM repasos_tarjeta r JOIN tarjetas_vocabulario t ON t.id = r.tarjeta_id
         WHERE t.perfil_id = $1 AND r.repasada_en >= $3 AND r.repasada_en <= $4
         GROUP BY 1
       )
       SELECT to_char(g.dia, 'YYYY-MM-DD') AS dia, COALESCE(p.repasos, 0)::int AS repasos, COALESCE(p.aciertos, 0)::int AS aciertos
       FROM (SELECT $5::date - n AS dia FROM generate_series($6::int - 1, 0, -1) AS n) g
       LEFT JOIN por_dia p ON p.dia = g.dia
       ORDER BY g.dia`,
      [perfilId, zona, m.inicioActividad, ahora, m.hoy, DIAS_ACTIVIDAD, NOTA_ACIERTO],
    ),
  ]);
  const porEstado = Object.fromEntries(ESTADOS_TARJETA.map((e) => [e, 0])) as Record<EstadoTarjeta, number>;
  for (const { estado, n } of estados) porEstado[estado] = n;
  const { repasos = 0, aciertos = 0 } = periodo[0] ?? {};
  return {
    total: estados.reduce((suma, f) => suma + f.n, 0),
    porEstado,
    repasos,
    aciertos,
    tasaAcierto: repasos ? aciertos / repasos : null,
    repasosPorDia,
  };
}

/**
 * El panel completo. `desde` (día en la zona) limita las series y los recuentos «del periodo»: niveles, semanas,
 * categorías, superados recientes y repasos; el resto es de siempre o de ahora. El perfil ya debe estar comprobado
 * (es del usuario).
 */
export async function progresoDePerfil(db: Consultor, perfilId: string, zona: string, ahora: Date, desde: Dia | null): Promise<Progreso> {
  const m = await marco(db, perfilId, zona, ahora, desde);
  const [racha, act, niv, err, voc] = await Promise.all([
    rachaDePerfil(db, perfilId, zona, ahora),
    actividad(db, perfilId, zona, ahora, m),
    niveles(db, perfilId, m.inicioPeriodo),
    errores(db, perfilId, zona, ahora, m),
    vocabulario(db, perfilId, zona, ahora, m),
  ]);
  return { zona, hoy: m.hoy, desde, actividad: { racha, ...act }, niveles: niv, errores: err, vocabulario: voc };
}
