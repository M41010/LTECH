/**
 * Invitaciones (ADR 0016): con el registro cerrado, solo se crea una cuenta con una invitación. Cada una es un token
 * aleatorio de 32 bytes, de un solo uso y con caducidad, del que la base de datos solo guarda el SHA-256. Puede ir
 * atada a un correo. La crean quien administra (`/api/admin/invitaciones`) o la consola (`crear-invitacion`).
 *
 * Sin dependencias de Express ni de la configuración: la usan las rutas y el script de consola.
 */
import type { EstadoInvitacion, Invitacion } from "@nucleo/tipos";
import { FORMA_TOKEN, generarToken, hashToken } from "../auth.js";
import { ErrorApi } from "../errores.js";
import type { Consultor } from "./perfiles.js";

/** Días que vale una invitación si no se dice otra cosa, y el máximo. */
export const DIAS_INVITACION_POR_DEFECTO = 7;
export const DIAS_INVITACION_MAXIMOS = 30;
/** Las invitaciones que ya no sirven (caducadas o anuladas y sin usar) se borran pasado este tiempo. */
const DIAS_CONSERVAR_INVITACIONES = 30;
/** Cuántas enseña la lista del admin (las más recientes). */
const MAX_LISTA = 200;

type FilaInvitacion = {
  id: string;
  correo: string | null;
  creada_en: Date;
  caduca_en: Date;
  usada_en: Date | null;
  revocada_en: Date | null;
  usada_por_id: string | null;
  usada_por_nombre: string | null;
};

const COLUMNAS = `i.id, i.correo, i.creada_en, i.caduca_en, i.usada_en, i.revocada_en,
  u.id AS usada_por_id, u.nombre AS usada_por_nombre`;
const DESDE = "invitaciones i LEFT JOIN usuarios u ON u.id = i.usada_por";

/** El estado de una invitación en un instante: usada y anulada ganan a caducada. */
export function estadoInvitacion(f: Pick<FilaInvitacion, "usada_en" | "revocada_en" | "caduca_en">, ahora: Date): EstadoInvitacion {
  if (f.usada_en) return "usada";
  if (f.revocada_en) return "revocada";
  return f.caduca_en <= ahora ? "caducada" : "pendiente";
}

const aInvitacion = (f: FilaInvitacion, ahora: Date): Invitacion => ({
  id: f.id,
  correo: f.correo,
  estado: estadoInvitacion(f, ahora),
  creadaEn: f.creada_en.toISOString(),
  caducaEn: f.caduca_en.toISOString(),
  usadaEn: f.usada_en?.toISOString() ?? null,
  usadaPor: f.usada_por_id && f.usada_por_nombre !== null ? { id: f.usada_por_id, nombre: f.usada_por_nombre } : null,
});

export type InvitacionCreada = { invitacion: Invitacion; token: string };

/**
 * Crea una invitación y devuelve su token, que solo se ve esta vez (se guarda su hash). `creadaPor` es null si la
 * crea la consola. `correo`, ya normalizado (minúsculas, sin espacios), o null para cualquiera.
 */
export async function crearInvitacion(
  db: Consultor,
  { creadaPor, correo, dias }: { creadaPor: string | null; correo: string | null; dias: number },
): Promise<InvitacionCreada> {
  if (!Number.isInteger(dias) || dias < 1 || dias > DIAS_INVITACION_MAXIMOS) {
    throw new Error(`Los días de una invitación van de 1 a ${DIAS_INVITACION_MAXIMOS}`);
  }
  if (correo !== null) {
    const { rows } = await db.query("SELECT 1 FROM usuarios WHERE correo = $1", [correo]);
    if (rows.length) {
      throw new ErrorApi(409, "correo_en_uso", "Ya hay una cuenta con ese correo: no le hace falta una invitación.", {
        correo: "Ya hay una cuenta con este correo.",
      });
    }
  }
  const token = generarToken();
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO invitaciones (token_hash, correo, creada_por, caduca_en)
     VALUES ($1, $2, $3, now() + make_interval(days => $4)) RETURNING id`,
    [hashToken(token), correo, creadaPor, dias],
  );
  const id = rows[0]?.id;
  if (!id) throw new Error("No se ha podido guardar la invitación");
  const invitacion = await buscarPorId(db, id);
  if (!invitacion) throw new Error("No se ha podido leer la invitación recién creada");
  return { invitacion, token };
}

async function buscarPorId(db: Consultor, id: string): Promise<Invitacion | null> {
  const { rows } = await db.query<FilaInvitacion>(`SELECT ${COLUMNAS} FROM ${DESDE} WHERE i.id = $1`, [id]);
  return rows[0] ? aInvitacion(rows[0], new Date()) : null;
}

/** Las invitaciones más recientes primero (todas las de la instancia: las ve cualquier admin). */
export async function listarInvitaciones(db: Consultor): Promise<Invitacion[]> {
  const { rows } = await db.query<FilaInvitacion>(`SELECT ${COLUMNAS} FROM ${DESDE} ORDER BY i.creada_en DESC, i.id LIMIT $1`, [MAX_LISTA]);
  const ahora = new Date();
  return rows.map((f) => aInvitacion(f, ahora));
}

export const errorInvitacionNoEncontrada = () =>
  new ErrorApi(404, "no_encontrado", "No existe esa invitación. Puede que se haya borrado: recarga la lista.");

/** Anula una invitación sin usar (si ya estaba anulada o caducada, no cambia nada). Una usada: `409 invitacion_usada`. */
export async function revocarInvitacion(db: Consultor, id: string): Promise<void> {
  const { rows } = await db.query(
    `UPDATE invitaciones SET revocada_en = COALESCE(revocada_en, now())
     WHERE id = $1 AND usada_en IS NULL
     RETURNING id`,
    [id],
  );
  if (rows.length) return;
  const existe = await db.query("SELECT 1 FROM invitaciones WHERE id = $1", [id]);
  if (!existe.rows.length) throw errorInvitacionNoEncontrada();
  throw new ErrorApi(409, "invitacion_usada", "Esta invitación ya se ha usado para crear una cuenta: no se puede anular.");
}

/** Borra las que ya no sirven desde hace un mes (caducadas o anuladas, sin usar). Las usadas se quedan con su cuenta. */
export async function purgarInvitaciones(db: Consultor): Promise<number> {
  const { rowCount } = await db.query(
    `DELETE FROM invitaciones
     WHERE usada_en IS NULL
       AND (caduca_en <= now() - make_interval(days => $1) OR revocada_en <= now() - make_interval(days => $1))`,
    [DIAS_CONSERVAR_INVITACIONES],
  );
  return rowCount ?? 0;
}

// ---------------------------------------------------------------------------------------------------------
// Registro con invitación
// ---------------------------------------------------------------------------------------------------------

const MENSAJES_NO_VALIDA: Record<Exclude<EstadoInvitacion, "pendiente"> | "no_existe", string> = {
  no_existe: "Esta invitación no existe o el enlace está incompleto. Copia el enlace entero o pide uno nuevo a quien te invitó.",
  usada: "Esta invitación ya se ha usado. Si la cuenta es tuya, entra con ella; si no, pide una invitación nueva.",
  revocada: "Esta invitación se ha anulado. Pide una nueva a quien te invitó.",
  caducada: "Esta invitación ha caducado. Pide una nueva a quien te invitó.",
};

const errorNoValida = (motivo: keyof typeof MENSAJES_NO_VALIDA) => new ErrorApi(403, "invitacion_no_valida", MENSAJES_NO_VALIDA[motivo]);

export type InvitacionValida = { id: string; correo: string | null; caducaEn: string };

/**
 * La invitación de ese token si se puede usar ahora; si no, `403 invitacion_no_valida` con el motivo (quien lo pide
 * ya tiene el token: decirle por qué no vale no le enseña nada nuevo). Con `bloquear`, `FOR UPDATE`: dentro de la
 * transacción del alta, dos registros a la vez con la misma invitación no pueden usarla los dos.
 */
export async function invitacionUsable(db: Consultor, token: string, bloquear = false): Promise<InvitacionValida> {
  if (!FORMA_TOKEN.test(token)) throw errorNoValida("no_existe");
  const { rows } = await db.query<Pick<FilaInvitacion, "id" | "correo" | "caduca_en" | "usada_en" | "revocada_en">>(
    `SELECT id, correo, caduca_en, usada_en, revocada_en FROM invitaciones WHERE token_hash = $1${bloquear ? " FOR UPDATE" : ""}`,
    [hashToken(token)],
  );
  const fila = rows[0];
  if (!fila) throw errorNoValida("no_existe");
  const estado = estadoInvitacion(fila, new Date());
  if (estado !== "pendiente") throw errorNoValida(estado);
  return { id: fila.id, correo: fila.correo, caducaEn: fila.caduca_en.toISOString() };
}

/** Si la invitación va atada a un correo, tiene que ser ese (ya normalizado). */
export function comprobarCorreoInvitado(invitacion: InvitacionValida, correo: string): void {
  if (invitacion.correo !== null && invitacion.correo !== correo) {
    throw new ErrorApi(403, "invitacion_otro_correo", "Esta invitación es para otro correo. Usa el correo al que te invitaron.", {
      correo: "Esta invitación es para otro correo.",
    });
  }
}

/** La marca como usada por la cuenta nueva (en la misma transacción del alta, con la fila ya bloqueada). */
export async function usarInvitacion(db: Consultor, id: string, usuarioId: string): Promise<void> {
  await db.query("UPDATE invitaciones SET usada_en = now(), usada_por = $2 WHERE id = $1", [id, usuarioId]);
}
