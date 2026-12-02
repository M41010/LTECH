/**
 * Tarjetas de vocabulario: las que tocan repasar, la lista para consultarlas, el repaso (FSRS del núcleo, ADR
 * 0006 y 0009) y el borrado. Todo se comprueba contra el usuario de la sesión: una tarjeta de otro es, para
 * quien pregunta, una que no existe (404).
 */
import type { Nota } from "@nucleo/fsrs";
import type { TarjetaVocabulario } from "@nucleo/tipos";
import { enTransaccion, type Pool } from "../db.js";
import { CIFRADAS } from "../cifrado.js";
import { aplicarRepaso, aTarjeta as aTarjetaGuardada, COLUMNAS_TARJETA, type FilaTarjeta, patronBusqueda } from "../dominio/tarjetas.js";
import { ErrorApi } from "../errores.js";
import type { Consultor } from "./perfiles.js";

/** La tarjeta del contrato, con el ejemplo descifrado (va cifrado y atado a su fila: ADR 0003). */
const aTarjeta = (f: FilaTarjeta): TarjetaVocabulario => aTarjetaGuardada({ ...f, ejemplo: CIFRADAS.tarjetaEjemplo.descifrar(f.id, f.ejemplo) });

export const errorTarjetaNoEncontrada = () =>
  new ErrorApi(404, "no_encontrado", "No existe esa tarjeta. Puede que se haya borrado: vuelve a la lista de vocabulario.");

/**
 * Criterio único de «pendiente» (el del repaso y el de `vocabularioPendiente` del perfil): vence ya. `$2` es
 * el instante de la consulta, que pone la API para que todas las cuentas usen el mismo reloj que `repasar`.
 */
const PENDIENTE = "t.vence <= $2";

export async function contarPendientes(db: Consultor, perfilId: string, ahora: Date): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM tarjetas_vocabulario t WHERE t.perfil_id = $1 AND ${PENDIENTE}`,
    [perfilId, ahora],
  );
  return rows[0]?.n ?? 0;
}

/** Las que vencen ya, las más atrasadas primero, y cuántas hay en total. */
export async function listarPendientes(
  db: Consultor,
  perfilId: string,
  ahora: Date,
  limite: number,
): Promise<{ tarjetas: TarjetaVocabulario[]; total: number }> {
  const [{ rows }, total] = await Promise.all([
    db.query<FilaTarjeta>(
      `SELECT ${COLUMNAS_TARJETA} FROM tarjetas_vocabulario t
       WHERE t.perfil_id = $1 AND ${PENDIENTE}
       ORDER BY t.vence, t.id LIMIT $3`,
      [perfilId, ahora, limite],
    ),
    contarPendientes(db, perfilId, ahora),
  ]);
  return { tarjetas: rows.map(aTarjeta), total };
}

/** Todas las del perfil por orden alfabético, con búsqueda en la expresión y la traducción. */
export async function listarTarjetas(
  db: Consultor,
  perfilId: string,
  { busqueda, pagina, porPagina }: { busqueda?: string; pagina: number; porPagina: number },
): Promise<{ tarjetas: TarjetaVocabulario[]; total: number }> {
  const patron = patronBusqueda(busqueda);
  const filtro = "t.perfil_id = $1 AND ($2::text IS NULL OR t.expresion ILIKE $2 OR t.traduccion ILIKE $2)";
  const [{ rows }, { rows: cuenta }] = await Promise.all([
    db.query<FilaTarjeta>(
      `SELECT ${COLUMNAS_TARJETA} FROM tarjetas_vocabulario t WHERE ${filtro}
       ORDER BY lower(t.expresion), t.id LIMIT $3 OFFSET $4`,
      [perfilId, patron, porPagina, (pagina - 1) * porPagina],
    ),
    db.query<{ n: number }>(`SELECT count(*)::int AS n FROM tarjetas_vocabulario t WHERE ${filtro}`, [perfilId, patron]),
  ]);
  return { tarjetas: rows.map(aTarjeta), total: cuenta[0]?.n ?? 0 };
}

/** La tarjeta si es de un perfil del usuario; si no, 404. Con `bloquear`, `FOR UPDATE` de la tarjeta. */
async function buscarTarjeta(db: Consultor, usuarioId: string, tarjetaId: string, bloquear = false): Promise<FilaTarjeta> {
  const { rows } = await db.query<FilaTarjeta>(
    `SELECT ${COLUMNAS_TARJETA} FROM tarjetas_vocabulario t
     JOIN perfiles_idioma p ON p.id = t.perfil_id
     WHERE t.id = $1 AND p.usuario_id = $2${bloquear ? " FOR UPDATE OF t" : ""}`,
    [tarjetaId, usuarioId],
  );
  const fila = rows[0];
  if (!fila) throw errorTarjetaNoEncontrada();
  return fila;
}

export type ResultadoRepaso = {
  tarjeta: TarjetaVocabulario;
  /** Cuándo vuelve a tocar (igual que `tarjeta.vence`). */
  proximoRepaso: string;
  /** Intervalo programado, en días (fraccionario en los pasos de aprendizaje). */
  intervaloDias: number;
};

/**
 * Repasa una tarjeta: bloquea la fila, aplica `repasar` del núcleo, guarda el estado nuevo y apunta el repaso
 * en `repasos_tarjeta`, todo en una transacción. Con `venceVisto` (el `vence` que tenía la tarjeta cuando se
 * enseñó), si la tarjeta ya no vence entonces es que ese repaso ya se guardó (un reintento tras un fallo de
 * red, otra pestaña): `409 tarjeta_ya_repasada` y no se repasa dos veces.
 */
export async function repasarTarjeta(
  pool: Pool,
  usuarioId: string,
  tarjetaId: string,
  nota: Nota,
  venceVisto: Date | undefined,
): Promise<ResultadoRepaso> {
  return enTransaccion(pool, async (cliente) => {
    const fila = await buscarTarjeta(cliente, usuarioId, tarjetaId, true);
    if (venceVisto && fila.vence.getTime() !== venceVisto.getTime()) {
      throw new ErrorApi(
        409,
        "tarjeta_ya_repasada",
        "Esta tarjeta ya estaba repasada (quizá desde otra pestaña o en un intento anterior). Sigue con la siguiente.",
      );
    }
    const { tarjeta, registro, intervaloDias } = aplicarRepaso(fila, nota, new Date());
    const { rows } = await cliente.query<FilaTarjeta>(
      `UPDATE tarjetas_vocabulario t SET estado = $2, estabilidad = $3, dificultad = $4, vence = $5, ultimo_repaso = $6,
         repeticiones = $7, lapsos = $8
       WHERE t.id = $1
       RETURNING ${COLUMNAS_TARJETA}`,
      [fila.id, tarjeta.estado, tarjeta.estabilidad, tarjeta.dificultad, tarjeta.vence, tarjeta.ultimoRepaso, tarjeta.repeticiones, tarjeta.lapsos],
    );
    await cliente.query(
      `INSERT INTO repasos_tarjeta (tarjeta_id, nota, repasada_en, estabilidad_antes, dificultad_antes, dias_transcurridos)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [fila.id, registro.nota, registro.repasadaEn, registro.estabilidadAntes, registro.dificultadAntes, registro.diasTranscurridos],
    );
    const actualizada = aTarjeta(rows[0] as FilaTarjeta);
    return { tarjeta: actualizada, proximoRepaso: actualizada.vence, intervaloDias };
  });
}

/** Borra la tarjeta (y sus repasos, en cascada). 404 si no existe o es de otro. */
export async function borrarTarjeta(db: Consultor, usuarioId: string, tarjetaId: string): Promise<void> {
  const { rowCount } = await db.query(
    `DELETE FROM tarjetas_vocabulario t USING perfiles_idioma p
     WHERE t.id = $1 AND p.id = t.perfil_id AND p.usuario_id = $2`,
    [tarjetaId, usuarioId],
  );
  if (!rowCount) throw errorTarjetaNoEncontrada();
}
