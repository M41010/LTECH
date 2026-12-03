/**
 * Almacén de los límites en PostgreSQL (tabla `limites`, ADR 0019): lo que antes vivía en la memoria de la API (los
 * intentos de entrar, los pares conocidos, las llamadas a la vez a la IA y a la voz, y el «un turno a la vez» de
 * cada sesión). Así sobrevive a un reinicio (un atacante no gana nada esperando a un despliegue) y vale igual con
 * varias copias de la API.
 *
 * - **Claves sin datos personales en claro.** Cada clave es `espacio[:tipo]:<HMAC-SHA-256 en hex>` (y, en los huecos
 *   de concurrencia, `/<id aleatorio>`). El HMAC usa una clave derivada de `CLAVE_CIFRADO` con HKDF y su propia
 *   etiqueta: con una copia de la base de datos y sin `CLAVE_CIFRADO` no se puede comprobar si una fila es de un
 *   correo o de una IP concretos (con un SHA-256 sin clave bastaría con probar las 2^32 IPv4).
 * - **Atómico.** Los intentos se cuentan con las filas bloqueadas (un `INSERT … ON CONFLICT DO UPDATE` en orden de
 *   clave, sin interbloqueos) y los huecos con un bloqueo consultivo del grupo: peticiones a la vez no pasan del límite.
 * - **Falla cerrado.** Si la base de datos no responde en `MS_PLAZO_LIMITES`, la petición se rechaza con
 *   `503 base_de_datos_no_disponible` (nunca se deja pasar sin contar).
 * - **Limpieza.** Las filas caducadas no cuentan (todas las consultas miran `caduca_en`) y `purgarLimites` las borra
 *   cada hora desde `server.ts`.
 * - **Un solo reloj: el de la base de datos.** Caducidades, concesiones y purga usan `now()` de PostgreSQL, nunca el
 *   reloj de la API: con varias copias, una con el reloj adelantado no puede dar por caducada (ni borrar) la
 *   concesión viva de otra.
 */
import { createHmac, randomBytes } from "node:crypto";
import { derivarClave } from "./cifrado.js";
import { type Cliente, MS_ESPERA_CONEXION, type Pool } from "./db.js";
import { ErrorApi } from "./errores.js";
import { registrarErrorInterno } from "./registro.js";

/** Etiqueta HKDF de la clave de los límites: distinta de la del cifrado y de la de las huellas del registro. */
export const ETIQUETA_LIMITES = "limites/v1";

/**
 * Cuánto se espera a la base de datos al comprobar un límite antes de rechazar la petición. Es también la espera
 * máxima del pool por una conexión (`connectionTimeoutMillis`, `db.ts`): ninguna espera queda sin acotar.
 */
export const MS_PLAZO_LIMITES = MS_ESPERA_CONEXION;

/**
 * Huella de una clave de límite: HMAC-SHA-256 (hex) de las partes, separadas por saltos de línea (ningún correo
 * validado ni ninguna IP los lleva). `tipo` entra en el HMAC: la misma IP da huellas distintas según el uso.
 */
export function huellaLimite(tipo: string, ...partes: string[]): string {
  return createHmac("sha256", derivarClave(ETIQUETA_LIMITES)).update([tipo, ...partes].join("\n")).digest("hex");
}

/** El 503 de cuando no se puede comprobar un límite: mejor rechazar que dejar pasar sin contar (ADR 0019). */
export function errorLimiteNoDisponible(que: string): ErrorApi {
  return new ErrorApi(
    503,
    "base_de_datos_no_disponible",
    `No se ha podido comprobar ${que} porque la base de datos no responde. Espera unos segundos y vuelve a intentarlo.`,
    undefined,
    { "Retry-After": "5" },
  );
}

/**
 * Ejecuta `trabajo` con un plazo: si la base de datos falla o tarda más de `ms`, lanza el 503 de `que`. Los
 * `ErrorApi` del trabajo pasan tal cual.
 *
 * Al agotarse el plazo se aborta `señal`: quien llamó ya tiene su 503, así que el trabajo que siga en marcha no debe
 * dejar nada hecho. `transaccionLimite` la mira al conseguir la conexión y antes del `COMMIT` (y deshace), y
 * `reservarHueco` borra el hueco si la transacción llegó a confirmarse justo al vencer el plazo: un hueco reservado
 * para nadie bloquearía al usuario hasta que caducara.
 */
export async function conPlazo<T>(ms: number, que: string, trabajo: (señal: AbortSignal) => Promise<T>): Promise<T> {
  const abortar = new AbortController();
  let temporizador: NodeJS.Timeout | undefined;
  const plazo = new Promise<never>((_, reject) => {
    temporizador = setTimeout(() => {
      abortar.abort();
      reject(new Error(`Plazo de ${ms} ms agotado al comprobar un límite`));
    }, ms);
  });
  try {
    return await Promise.race([trabajo(abortar.signal), plazo]);
  } catch (error) {
    if (error instanceof ErrorApi) throw error;
    registrarErrorInterno(error, { metodo: "-", ruta: "limites" });
    throw errorLimiteNoDisponible(que);
  } finally {
    clearTimeout(temporizador);
  }
}

/** Lo que lanza el trabajo que sigue en marcha cuando su plazo ya ha pasado (quien llamó ya tiene su 503). */
export class PlazoAgotado extends Error {
  constructor() {
    super("Plazo agotado: la transacción del límite se deshace");
    this.name = "PlazoAgotado";
  }
}

/**
 * Transacción corta para un límite, con `statement_timeout` y `lock_timeout` del servidor: si algo se queda
 * esperando, PostgreSQL lo corta y suelta los bloqueos. `trabajo` devuelve `confirmar: false` para deshacer.
 *
 * Con `señal` (la de `conPlazo`): si el plazo ha pasado al conseguir la conexión, no se empieza nada; si pasa antes
 * del `COMMIT`, se deshace. Así una espera larga por una conexión no confirma nada que ya nadie espera.
 */
export async function transaccionLimite<T>(
  pool: Pick<Pool, "connect">,
  ms: number,
  trabajo: (cliente: Cliente) => Promise<{ valor: T; confirmar: boolean }>,
  señal?: AbortSignal,
): Promise<T> {
  const cliente = await pool.connect();
  if (señal?.aborted) {
    cliente.release();
    throw new PlazoAgotado();
  }
  try {
    // Sin parámetros: varias órdenes en una sola ida y vuelta.
    const plazo = Math.max(1, Math.floor(ms));
    await cliente.query(`BEGIN; SET LOCAL statement_timeout = ${plazo}; SET LOCAL lock_timeout = ${plazo}`);
    const { valor, confirmar } = await trabajo(cliente);
    if (confirmar && señal?.aborted) throw new PlazoAgotado();
    await cliente.query(confirmar ? "COMMIT" : "ROLLBACK");
    return valor;
  } catch (error) {
    await cliente.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    cliente.release();
  }
}

// ---------------------------------------------------------------------------------------------------------
// Huecos de concurrencia: «como mucho N a la vez» con una concesión que se renueva mientras dura
// ---------------------------------------------------------------------------------------------------------

/** Cuánto vale un hueco sin renovar: si la API se cae con una llamada en marcha, el hueco se libera solo. */
export const MS_CONCESION_HUECO = 60_000;

export type OpcionesHueco = {
  /** `espacio:<huella>`: lo que comparte el máximo (p. ej. las llamadas a la IA de un usuario). */
  grupo: string;
  maximo: number;
  /** Si el hueco es de una cuenta: al borrarla se borra (ON DELETE CASCADE). */
  usuarioId?: string | null;
  /**
   * Comprobación previa en la misma transacción, antes de tocar el grupo (p. ej. que la sesión es de quien pide): si
   * lanza, no se reserva nada y el error llega tal cual.
   */
  comprobar?: (cliente: Cliente) => Promise<void>;
  msPlazo?: number;
  msConcesion?: number;
  /** Para el 503: «el límite de uso de la IA», etc. */
  que: string;
};

/** Lo que devuelve un hueco reservado: liberarlo (nunca lanza; espérala antes de responder). */
export type Liberar = () => Promise<void>;

/**
 * Reserva un hueco del grupo si hay menos de `maximo` vigentes; si no, devuelve `null`. Mientras se tiene, se renueva
 * cada tercio de la concesión. El bloqueo consultivo del grupo (dentro de la transacción) hace atómicos el recuento y
 * la inserción: dos peticiones a la vez no ven las dos el mismo hueco libre.
 */
export async function reservarHueco(pool: Pick<Pool, "connect" | "query">, opciones: OpcionesHueco): Promise<Liberar | null> {
  const { grupo, maximo, usuarioId = null, comprobar, msPlazo = MS_PLAZO_LIMITES, msConcesion = MS_CONCESION_HUECO, que } = opciones;
  const clave = `${grupo}/${randomBytes(16).toString("hex")}`;
  const reservado = await conPlazo(msPlazo, que, async (señal) => {
    const hecho = await transaccionLimite(
      pool,
      msPlazo,
      async (cliente) => {
        if (comprobar) await comprobar(cliente);
        await cliente.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [grupo]);
        // La columna es COLLATE "C": el rango `grupo/` … `grupo0` son exactamente las claves `grupo/<id>`.
        const { rows } = await cliente.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM limites WHERE clave > $1 AND clave < $2 AND caduca_en > now()",
          [`${grupo}/`, `${grupo}0`],
        );
        if ((rows[0]?.n ?? 0) >= maximo) return { valor: false, confirmar: false };
        await cliente.query(
          "INSERT INTO limites (clave, contador, caduca_en, usuario_id) VALUES ($1, 1, now() + $2::float8 * interval '1 millisecond', $3)",
          [clave, msConcesion, usuarioId],
        );
        return { valor: true, confirmar: true };
      },
      señal,
    );
    // Confirmado justo al vencer el plazo: quien lo pidió ya tiene su 503 y nadie lo liberaría.
    if (hecho && señal.aborted) {
      await pool.query("DELETE FROM limites WHERE clave = $1", [clave]).catch(() => undefined);
      return false;
    }
    return hecho;
  });
  if (!reservado) return null;

  // Si falla una renovación no pasa nada grave: como mucho, el hueco caduca antes de tiempo.
  const renovar = setInterval(() => {
    pool
      .query("UPDATE limites SET caduca_en = now() + $2::float8 * interval '1 millisecond' WHERE clave = $1", [clave, msConcesion])
      .catch(() => undefined);
  }, Math.max(1000, Math.floor(msConcesion / 3)));
  renovar.unref();
  let liberado: Promise<void> | null = null;
  return () => {
    liberado ??= (async () => {
      clearInterval(renovar);
      await pool.query("DELETE FROM limites WHERE clave = $1", [clave]).catch((error: unknown) => {
        // Si no se puede borrar, caduca sola en `msConcesion`.
        registrarErrorInterno(error, { metodo: "-", ruta: "limites" });
      });
    })();
    return liberado;
  };
}

/** Borra lo caducado según el reloj de la base de datos (lo llama `server.ts` cada hora). Devuelve cuántas filas. */
export async function purgarLimites(pool: Pick<Pool, "query">): Promise<number> {
  const { rowCount } = await pool.query("DELETE FROM limites WHERE caduca_en <= now()");
  return rowCount ?? 0;
}
