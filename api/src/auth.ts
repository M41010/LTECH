/**
 * Contraseñas, sesiones de usuario y protecciones de la autenticación (ADR 0004).
 *
 * - Contraseñas con scrypt (N=2^15, r=8, p=3), guardadas como `scrypt$N$r$p$sal$clave`.
 * - Sesión: token aleatorio de 32 bytes; en la base de datos, solo su SHA-256. La web lo lleva en la cookie
 *   `ltech_sesion` y la app en `Authorization: Bearer` (ADR 0014). Cada sesión guarda su tipo (`web` o `movil`) y
 *   solo vale por su vía. Caduca tras 30 días sin uso y, siempre, a los 90 días de entrar (`PLAZOS_SESION`, por
 *   tipo). El uso se apunta como mucho cada minuto.
 * - Límite de intentos al entrar, en PostgreSQL, por (IP, correo), por IP y por correo (ADR 0010 y 0019).
 * - Las peticiones que cambian datos exigen un `Origin` permitido, salvo las de la app: con `Bearer` y sin
 *   cookies no hay credenciales que el navegador mande solo, así que no hay CSRF (ADR 0014).
 * - Roles (`admin` o `alumno`, ADR 0016): el de la cuenta viaja con la sesión y `requiereAdmin` lo exige.
 */
import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import type { Rol } from "@nucleo/tipos";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { Pool } from "./db.js";
import { ErrorApi } from "./errores.js";
import { conPlazo, huellaLimite, MS_PLAZO_LIMITES, transaccionLimite } from "./limites.js";
import { registrarSeguridad } from "./registro.js";

// ---------------------------------------------------------------------------------------------------------
// Contraseñas
// ---------------------------------------------------------------------------------------------------------

type CosteScrypt = { N: number; r: number; p: number };
/** Mínimo de OWASP para scrypt con 32 MiB de memoria. */
const SCRYPT: CosteScrypt = { N: 2 ** 15, r: 8, p: 3 };
const SCRYPT_MAXMEM = 256 * 1024 * 1024;
const BYTES_CLAVE = 64;

function derivar(contrasena: string, sal: Buffer, coste: CosteScrypt): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(contrasena.normalize("NFC"), sal, BYTES_CLAVE, { ...coste, maxmem: SCRYPT_MAXMEM }, (error, clave) =>
      error ? reject(error) : resolve(clave),
    );
  });
}

/** `scrypt$N$r$p$sal$clave`: con los parámetros, para poder subirlos sin dejar fuera a nadie. */
export async function hashContrasena(contrasena: string): Promise<string> {
  const sal = randomBytes(16);
  const clave = await derivar(contrasena, sal, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${sal.toString("base64")}$${clave.toString("base64")}`;
}

/** Partes de un hash guardado; null si no se entiende o pide un coste fuera de lo razonable. */
function leerHash(guardado: string): { coste: CosteScrypt; sal: Buffer; clave: Buffer } | null {
  const partes = guardado.split("$");
  if (partes.length !== 6 || partes[0] !== "scrypt") return null;
  const [N = 0, r = 0, p = 0] = partes.slice(1, 4).map(Number);
  const razonable = Number.isInteger(N) && N >= 2 ** 14 && N <= 2 ** 17 && (N & (N - 1)) === 0
    && Number.isInteger(r) && r >= 8 && r <= 16 && Number.isInteger(p) && p >= 1 && p <= 16;
  const sal = Buffer.from(partes[4] ?? "", "base64");
  const clave = Buffer.from(partes[5] ?? "", "base64");
  return razonable && sal.length > 0 && clave.length > 0 ? { coste: { N, r, p }, sal, clave } : null;
}

/** Compara en tiempo constante. Un hash ilegible nunca vale. */
export async function verificarContrasena(contrasena: string, guardado: string): Promise<boolean> {
  const hash = leerHash(guardado);
  if (!hash) return false;
  const calculada = await derivar(contrasena, hash.sal, hash.coste);
  return calculada.length === hash.clave.length && timingSafeEqual(calculada, hash.clave);
}

// Si el correo no existe se compara contra esto: mismo trabajo y mismo tiempo que con una contraseña errónea.
let hashFicticio: Promise<string> | null = null;
export const obtenerHashFicticio = (): Promise<string> => (hashFicticio ??= hashContrasena(randomBytes(16).toString("hex")));

/** El correo se guarda y se busca en minúsculas y sin espacios alrededor. */
export const normalizarCorreo = (correo: string): string => correo.trim().toLowerCase();

// ---------------------------------------------------------------------------------------------------------
// Límite de intentos al entrar
// ---------------------------------------------------------------------------------------------------------

export const MINUTOS_BLOQUEO = 15;
const MS_BLOQUEO = MINUTOS_BLOQUEO * 60 * 1000;
/** Fallos que bloquean durante 15 minutos, según qué se cuente. */
export const LIMITES_INTENTOS = {
  // Un correo desde una misma IP: quien prueba contraseñas solo se bloquea a sí mismo.
  par: 5,
  // Una IP contra cualquier correo: frena a quien prueba muchas cuentas.
  ip: 20,
  // Un correo desde todas las IP: frena un ataque repartido entre muchas direcciones.
  correo: 50,
} as const;
/** Cuánto se recuerda un par (IP, correo) que ha entrado bien. */
export const DIAS_PAR_CONOCIDO = 30;
const MS_PAR_CONOCIDO = DIAS_PAR_CONOCIDO * 86_400_000;

type TipoIntento = "p" | "i" | "c";
type ClaveIntento = { clave: string; tipo: TipoIntento; limite: number };
/** Una fila de intentos vista con el reloj de la base de datos: si sigue vigente y cuántos ms le quedan. */
type FilaIntento = { clave: string; contador: number; bloqueado: boolean; vigente: boolean; ms: number };

export type OpcionesLimitador = {
  /** Separa limitadores que no comparten cuenta: `entrar` (por defecto) y `cuenta` (contraseña actual). */
  espacio?: string;
  /** Cuánto se espera a la base de datos antes de rechazar el intento (falla cerrado, ADR 0019). */
  msPlazo?: number;
};

const QUE_INTENTOS = "el límite de intentos";

/** `x::float8 * interval '1 millisecond'`: los plazos van en ms como parámetro y se suman a `now()` en SQL. */
const MS = "::float8 * interval '1 millisecond'";

/**
 * Bloqueo temporal tras varios fallos, en PostgreSQL (tabla `limites`, ADR 0010 y 0019): sobrevive a un reinicio y
 * vale con varias copias de la API.
 *
 * - El par (IP, correo) se bloquea siempre a los 5 fallos: quien prueba contraseñas desde una IP solo se bloquea a
 *   sí mismo, durante 15 minutos.
 * - La IP (20 fallos contra cualquier correo) y el correo (50 fallos desde cualquier IP) frenan a quien prueba
 *   muchas cuentas o reparte el ataque. Pero no bloquean un **par conocido**: una IP desde la que ese correo ya
 *   entró bien en los últimos 30 días. Así nadie puede dejar fuera al dueño de forma indefinida con fallos desde
 *   su propia IP o desde muchas: desde su IP habitual, el dueño solo depende de sus propios 5 intentos.
 *
 * Cada fila es `(clave, contador, bloqueado, caduca_en)`: se olvida al acabar el bloqueo o tras 15 minutos sin
 * fallos (`caduca_en` = último fallo + 15 minutos, con el reloj de la base de datos). Las claves llevan el HMAC del
 * correo y de la IP, nunca el valor. Si la base de datos no responde, el intento se rechaza con 503 (falla cerrado).
 */
export class LimitadorIntentos {
  /** Prefijo de sus claves en `limites` (las pruebas lo usan para mover sus filas en el tiempo). */
  readonly espacio: string;
  private msPlazo: number;

  constructor(
    private pool: Pick<Pool, "connect" | "query">,
    { espacio = "entrar", msPlazo = MS_PLAZO_LIMITES }: OpcionesLimitador = {},
  ) {
    if (!/^[a-z0-9]+$/.test(espacio)) throw new Error(`Espacio de límites no válido: ${espacio}`);
    this.espacio = espacio;
    this.msPlazo = msPlazo;
  }

  private claves(correo: string, ip: string): ClaveIntento[] {
    const e = this.espacio;
    return [
      { clave: `${e}:p:${huellaLimite(`${e}:p`, correo, ip)}`, tipo: "p", limite: LIMITES_INTENTOS.par },
      { clave: `${e}:i:${huellaLimite(`${e}:i`, ip)}`, tipo: "i", limite: LIMITES_INTENTOS.ip },
      { clave: `${e}:c:${huellaLimite(`${e}:c`, correo)}`, tipo: "c", limite: LIMITES_INTENTOS.correo },
    ];
  }

  private claveConocido(correo: string, ip: string): string {
    return `${this.espacio}:k:${huellaLimite(`${this.espacio}:k`, correo, ip)}`;
  }

  private plazo<T>(trabajo: (señal: AbortSignal) => Promise<T>): Promise<T> {
    return conPlazo(this.msPlazo, QUE_INTENTOS, trabajo);
  }

  /**
   * Milisegundos de bloqueo que quedan, vistos en una sola consulta sin bloquear nada (las tres claves y la del par
   * conocido). Para un par conocido solo cuenta la clave del propio par.
   */
  private async bloqueo(correo: string, ip: string): Promise<number> {
    const claves = this.claves(correo, ip);
    const claveConocido = this.claveConocido(correo, ip);
    const { rows } = await this.pool.query<{ clave: string; bloqueado: boolean; ms: number }>(
      `SELECT clave, bloqueado, (extract(epoch FROM caduca_en - now()) * 1000)::float8 AS ms
       FROM limites WHERE clave = ANY($1::text[]) AND caduca_en > now()`,
      [[...claves.map((c) => c.clave), claveConocido]],
    );
    const conocido = rows.some((f) => f.clave === claveConocido);
    const queBloquean = new Set(claves.filter((c) => !conocido || c.tipo === "p").map((c) => c.clave));
    return Math.max(0, ...rows.filter((f) => f.bloqueado && queBloquean.has(f.clave)).map((f) => Math.round(f.ms)));
  }

  /** Si este correo ha entrado bien desde esta IP hace menos de 30 días. */
  esConocido(correo: string, ip: string): Promise<boolean> {
    return this.plazo(async () => {
      const { rows } = await this.pool.query("SELECT 1 FROM limites WHERE clave = $1 AND caduca_en > now()", [this.claveConocido(correo, ip)]);
      return rows.length > 0;
    });
  }

  /**
   * Apunta el par como conocido (al entrar bien o al crear la cuenta desde esa IP). Con `usuarioId`, la fila se va
   * con la cuenta al borrarla.
   */
  recordar(correo: string, ip: string, usuarioId: string | null = null): Promise<void> {
    return this.plazo(async () => {
      await this.pool.query(
        `INSERT INTO limites AS l (clave, contador, caduca_en, usuario_id) VALUES ($1, 0, now() + $2${MS}, $3)
         ON CONFLICT (clave) DO UPDATE SET caduca_en = EXCLUDED.caduca_en, usuario_id = COALESCE(EXCLUDED.usuario_id, l.usuario_id)`,
        [this.claveConocido(correo, ip), MS_PAR_CONOCIDO, usuarioId],
      );
    });
  }

  /** Milisegundos que quedan de bloqueo para este correo e IP; 0 si no está bloqueado. No cuenta nada. */
  restante(correo: string, ip: string): Promise<number> {
    return this.plazo(() => this.bloqueo(correo, ip));
  }

  /**
   * Reserva un intento antes de comprobar la contraseña: devuelve los ms de bloqueo si lo está (y no cuenta
   * nada); si no, cuenta ya el intento como fallo y devuelve 0. Así cientos de intentos a la vez no ven todos
   * el contador a cero mientras se calcula el hash.
   *
   * Primero, una consulta sin transacción ni bloqueos: un intento ya bloqueado (lo normal en un ataque) se rechaza
   * ahí, sin ocupar una conexión con una transacción ni esperar a las filas que bloquean los demás. Así una avalancha
   * contra un correo bloqueado no hace cola en su fila ni deja sin conexiones al dueño.
   *
   * Si no lo está, una transacción con las tres filas bloqueadas (en orden de clave: dos intentos a la vez nunca se
   * interbloquean) vuelve a comprobarlo y cuenta el fallo. El segundo de dos intentos simultáneos espera al primero y
   * ve ya su fallo contado.
   */
  empezar(correo: string, ip: string): Promise<number> {
    const claves = this.claves(correo, ip).sort((a, b) => (a.clave < b.clave ? -1 : 1));
    const claveConocido = this.claveConocido(correo, ip);
    return this.plazo(async (señal) => {
      const yaBloqueado = await this.bloqueo(correo, ip);
      if (yaBloqueado > 0) return yaBloqueado;
      return transaccionLimite(
        this.pool,
        this.msPlazo,
        async (cliente) => {
          // Crea las filas que falten (ya caducadas: cuentan como cero) y bloquea todas, en orden de clave.
          const { rows } = await cliente.query<FilaIntento>(
            `INSERT INTO limites AS l (clave, contador, caduca_en)
             SELECT clave, 0, now() FROM unnest($1::text[]) WITH ORDINALITY AS n(clave, orden) ORDER BY orden
             ON CONFLICT (clave) DO UPDATE SET clave = EXCLUDED.clave
             RETURNING clave, contador, bloqueado, caduca_en > now() AS vigente,
                       (extract(epoch FROM caduca_en - now()) * 1000)::float8 AS ms`,
            [claves.map((c) => c.clave)],
          );
          const vigente = new Map(rows.map((f) => [f.clave, f.vigente ? f : null]));
          const { rows: conocido } = await cliente.query("SELECT 1 FROM limites WHERE clave = $1 AND caduca_en > now()", [claveConocido]);
          // Para un par conocido, solo bloquea la clave del propio par.
          const queBloquean = conocido.length > 0 ? claves.filter((c) => c.tipo === "p") : claves;
          const restante = Math.max(
            0,
            ...queBloquean.map((c) => {
              const fila = vigente.get(c.clave);
              return fila?.bloqueado ? Math.round(fila.ms) : 0;
            }),
          );
          if (restante > 0) return { valor: restante, confirmar: false };

          // Cuenta el fallo en las tres. Se olvida 15 minutos después del último fallo (o al acabar el bloqueo).
          const contadores = claves.map((c) => (vigente.get(c.clave)?.contador ?? 0) + 1);
          await cliente.query(
            `UPDATE limites AS l SET contador = n.contador, bloqueado = n.bloqueado, caduca_en = now() + $4${MS}
             FROM unnest($1::text[], $2::int[], $3::boolean[]) AS n(clave, contador, bloqueado)
             WHERE l.clave = n.clave`,
            [claves.map((c) => c.clave), contadores, claves.map((c, i) => (contadores[i] ?? 0) >= c.limite), MS_BLOQUEO],
          );
          return { valor: 0, confirmar: true };
        },
        señal,
      );
    });
  }

  /**
   * Tras un acierto se olvidan los fallos de ese correo. Los de la IP no (solo se devuelve el intento
   * reservado): si no, quien tiene una cuenta podría vaciar su contador entrando y probar correos ajenos.
   */
  acertar(correo: string, ip: string, usuarioId: string | null = null): Promise<void> {
    const claves = this.claves(correo, ip);
    const deLaIp = claves.find((c) => c.tipo === "i") as ClaveIntento;
    return this.plazo(async () => {
      await this.recordar(correo, ip, usuarioId);
      await this.pool.query("DELETE FROM limites WHERE clave = ANY($1::text[])", [claves.filter((c) => c.tipo !== "i").map((c) => c.clave)]);
      // Devuelve el intento a la IP: si baja del límite, deja de estar bloqueada; a cero, se borra.
      await this.pool.query(
        "UPDATE limites SET contador = GREATEST(contador - 1, 0), bloqueado = bloqueado AND contador - 1 >= $2 WHERE clave = $1 AND caduca_en > now()",
        [deLaIp.clave, deLaIp.limite],
      );
      await this.pool.query("DELETE FROM limites WHERE clave = $1 AND contador <= 0", [deLaIp.clave]);
    });
  }
}

// ---------------------------------------------------------------------------------------------------------
// Sesiones
// ---------------------------------------------------------------------------------------------------------

export const COOKIE_SESION = "ltech_sesion";
/**
 * Con HTTPS (`COOKIE_SEGURA=1`), la cookie lleva el prefijo `__Host-`: el navegador solo la acepta con `Secure`,
 * `Path=/` y sin `Domain`, así que otro subdominio no puede fijarla ni pisarla. Sin HTTPS no se puede usar (el
 * navegador la rechazaría), por eso el nombre depende de la configuración.
 */
export const COOKIE_SESION_SEGURA = `__Host-${COOKIE_SESION}`;
export const nombreCookieSesion = (segura: boolean): string => (segura ? COOKIE_SESION_SEGURA : COOKIE_SESION);
/** Tipos de sesión: la de la web (cookie) y la de la app (`Authorization: Bearer`). Cada una solo vale por su vía. */
export const TIPOS_SESION_AUTH = ["web", "movil"] as const;
export type TipoSesionAuth = (typeof TIPOS_SESION_AUTH)[number];

export type PlazosSesion = { diasInactividad: number; diasMaximos: number };
/**
 * Cuánto dura una sesión de cada tipo: tras `diasInactividad` sin uso y, siempre, a los `diasMaximos` de entrar. Hoy
 * coinciden; el razonamiento está en el ADR 0014. El mensaje de `inactividad` ya va por tipo.
 */
export const PLAZOS_SESION: Readonly<Record<TipoSesionAuth, PlazosSesion>> = {
  // Un navegador propio: la cookie es HttpOnly y SameSite=Lax.
  web: { diasInactividad: 30, diasMaximos: 90 },
  // El teléfono guarda el token en su almacén cifrado (SecureStore), solo en ese dispositivo.
  movil: { diasInactividad: 30, diasMaximos: 90 },
};
export const DIAS_INACTIVIDAD = PLAZOS_SESION.web.diasInactividad;
export const DIAS_MAXIMOS = PLAZOS_SESION.web.diasMaximos;
/** El último uso se apunta como mucho una vez por minuto, para no escribir en cada petición. */
export const SEGUNDOS_ENTRE_APUNTES = 60;
/** Tras caducar, la sesión se guarda una semana más solo para poder decir por qué ya no vale. */
const DIAS_CONSERVAR_CADUCADAS = 7;

export type UsuarioSesion = { id: string; correo: string; nombre: string; rol: Rol; creadoEn: string };

declare module "express-serve-static-core" {
  interface Request {
    /** Lo pone `requiereSesion`. */
    usuario?: UsuarioSesion;
  }
}

export const hashToken = (token: string): string => createHash("sha256").update(token).digest("hex");

/** Token aleatorio de 32 bytes en base64url (43 caracteres): sesiones e invitaciones. */
export const generarToken = (): string => randomBytes(32).toString("base64url");

/** La forma de nuestros tokens: 32 bytes en base64url, 43 caracteres. */
export const FORMA_TOKEN = /^[A-Za-z0-9_-]{43}$/;

/**
 * Crea una sesión del tipo indicado y devuelve su token: la web lo pone en la cookie y la app lo recibe en el
 * cuerpo. En la base de datos solo queda su hash.
 */
export async function crearSesion(pool: Pick<Pool, "query">, usuarioId: string, tipo: TipoSesionAuth = "web"): Promise<string> {
  const token = generarToken();
  // Entrar también es usar la cuenta: la lista de cuentas del admin enseña el último uso (ADR 0016).
  await pool.query(
    `WITH nueva AS (
       INSERT INTO sesiones_auth (token_hash, usuario_id, tipo, caduca_en)
       VALUES ($1, $2, $3, now() + make_interval(days => $4))
       RETURNING usuario_id
     )
     UPDATE usuarios SET ultimo_uso = now() FROM nueva WHERE usuarios.id = nueva.usuario_id`,
    [hashToken(token), usuarioId, tipo, PLAZOS_SESION[tipo].diasMaximos],
  );
  return token;
}

/** Cierra la sesión de esa credencial; un token de la otra vía no cierra nada (como en `comprobarSesion`). */
export async function cerrarSesion(pool: Pick<Pool, "query">, { token, tipo }: Credencial): Promise<void> {
  await pool.query("DELETE FROM sesiones_auth WHERE token_hash = $1 AND tipo = $2", [hashToken(token), tipo]);
}

/** Cierra las demás sesiones del usuario: todas menos la de esa credencial. Devuelve cuántas había. */
export async function cerrarOtrasSesiones(pool: Pick<Pool, "query">, usuarioId: string, actual: Credencial | undefined): Promise<number> {
  const { rowCount } = await pool.query("DELETE FROM sesiones_auth WHERE usuario_id = $1 AND token_hash <> $2", [
    usuarioId,
    actual ? hashToken(actual.token) : "",
  ]);
  return rowCount ?? 0;
}

/** Cierra todas las sesiones del usuario (en todos los dispositivos). Devuelve cuántas había. */
export async function cerrarTodasLasSesiones(pool: Pick<Pool, "query">, usuarioId: string): Promise<number> {
  const { rowCount } = await pool.query("DELETE FROM sesiones_auth WHERE usuario_id = $1", [usuarioId]);
  return rowCount ?? 0;
}

/** Borra las sesiones que ya no valen desde hace más de una semana. */
export async function purgarSesionesCaducadas(pool: Pool): Promise<number> {
  const { rowCount } = await pool.query(
    `DELETE FROM sesiones_auth
     WHERE caduca_en <= now() - make_interval(days => $1)
        OR ultimo_uso <= now() - make_interval(days => $2)`,
    // Con la inactividad más larga de los tipos: una sesión de plazo más corto se borra algo más tarde, nada más.
    [DIAS_CONSERVAR_CADUCADAS, Math.max(...TIPOS_SESION_AUTH.map((t) => PLAZOS_SESION[t].diasInactividad)) + DIAS_CONSERVAR_CADUCADAS],
  );
  return rowCount ?? 0;
}

/** Valor de una cookie de la cabecera `Cookie`. */
export function leerCookie(cabecera: string | undefined, nombre: string): string | undefined {
  for (const parte of (cabecera ?? "").split(";")) {
    const [clave, ...valor] = parte.trim().split("=");
    if (clave === nombre) return valor.join("=");
  }
  return undefined;
}

/** El valor de `Authorization` si usa el esquema `Bearer` (sin comprobar su forma); undefined si no. */
function bearerDe(req: Request): string | undefined {
  const coincidencia = /^Bearer +(\S*) *$/i.exec(req.get("authorization") ?? "");
  return coincidencia ? (coincidencia[1] ?? "") : undefined;
}

/** Si la petición trae `Authorization: Bearer …` (la vía de la app). */
export const traeBearer = (req: Request): boolean => bearerDe(req) !== undefined;

/** El token de una petición y la vía por la que llega, que decide qué tipo de sesión puede ser. */
export type Credencial = { token: string; tipo: TipoSesionAuth };

/**
 * Credencial de la petición: la cookie de sesión (web) o `Authorization: Bearer` (app), solo si el token tiene la
 * forma de uno nuestro. El nombre de la cookie lo fija `crearApp` en `app.locals.cookieSesion`: con HTTPS solo vale
 * la `__Host-`. Con las dos a la vez, `400 autenticacion_ambigua`: no se adivina cuál quería usar.
 */
export function credencialDePeticion(req: Request): Credencial | undefined {
  const nombre = (req.app.locals.cookieSesion as string | undefined) ?? COOKIE_SESION;
  const cookie = leerCookie(req.headers.cookie, nombre);
  const bearer = bearerDe(req);
  if (cookie !== undefined && bearer !== undefined) {
    registrarSeguridad("autenticacion_ambigua", { metodo: req.method, ruta: req.path });
    throw new ErrorApi(
      400,
      "autenticacion_ambigua",
      "La petición trae dos sesiones (cookie y cabecera Authorization). Manda solo una y vuelve a intentarlo.",
    );
  }
  if (bearer !== undefined) return FORMA_TOKEN.test(bearer) ? { token: bearer, tipo: "movil" } : undefined;
  return cookie && FORMA_TOKEN.test(cookie) ? { token: cookie, tipo: "web" } : undefined;
}

/** Por qué no hay sesión válida. Va como `codigo` en el 401. */
export type FinSesion = "sin_sesion" | "caducada" | "inactividad";
export function mensajeFinSesion(fin: FinSesion, tipo: TipoSesionAuth = "web"): string {
  if (fin === "sin_sesion") return "Inicia sesión para continuar.";
  if (fin === "caducada") return "Tu sesión ha caducado. Vuelve a entrar.";
  return `Tu sesión se ha cerrado tras ${PLAZOS_SESION[tipo].diasInactividad} días sin usarla. Vuelve a entrar.`;
}

export type ComprobacionSesion =
  | { usuario: UsuarioSesion; fin?: undefined; tipo: TipoSesionAuth }
  | { usuario?: undefined; fin: FinSesion; tipo: TipoSesionAuth };

/**
 * Comprueba la credencial y, si hace más de un minuto del último apunte, apunta este uso. Una sesión solo vale por
 * su vía: el token de la app en una cookie, o el de la web como `Bearer`, es como un token que no existe.
 */
export async function comprobarSesion(pool: Pool, credencial: Credencial | undefined): Promise<ComprobacionSesion> {
  if (!credencial) return { fin: "sin_sesion", tipo: "web" };
  const { token, tipo } = credencial;
  const tokenHash = hashToken(token);
  const { rows } = await pool.query<{
    id: string; correo: string; nombre: string; rol: Rol; creado_en: Date;
    caducada: boolean; inactiva: boolean; apuntar: boolean;
  }>(
    // Una cuenta borrada se lleva sus sesiones (ON DELETE CASCADE): su token deja de valer al instante.
    `SELECT u.id, u.correo, u.nombre, u.rol, u.creado_en,
       s.caduca_en <= now() AS caducada,
       s.ultimo_uso <= now() - make_interval(days => $2) AS inactiva,
       s.ultimo_uso <= now() - make_interval(secs => $3) AS apuntar
     FROM sesiones_auth s JOIN usuarios u ON u.id = s.usuario_id
     WHERE s.token_hash = $1 AND s.tipo = $4`,
    [tokenHash, PLAZOS_SESION[tipo].diasInactividad, SEGUNDOS_ENTRE_APUNTES, tipo],
  );
  const fila = rows[0];
  // Un token que no está: cerrada, de una cuenta borrada, purgada tras caducar hace tiempo o de la otra vía.
  if (!fila || fila.caducada) return { fin: "caducada", tipo };
  if (fila.inactiva) return { fin: "inactividad", tipo };
  if (fila.apuntar) {
    // La condición repetida evita que varias peticiones a la vez escriban todas.
    // El de la cuenta va con el de la sesión: es el «último uso» de la lista de cuentas (ADR 0016).
    await pool.query(
      `WITH apunte AS (
         UPDATE sesiones_auth SET ultimo_uso = now()
         WHERE token_hash = $1 AND ultimo_uso <= now() - make_interval(secs => $2)
         RETURNING usuario_id
       )
       UPDATE usuarios SET ultimo_uso = now() FROM apunte WHERE usuarios.id = apunte.usuario_id`,
      [tokenHash, SEGUNDOS_ENTRE_APUNTES],
    );
  }
  return {
    usuario: { id: fila.id, correo: fila.correo, nombre: fila.nombre, rol: fila.rol, creadoEn: fila.creado_en.toISOString() },
    tipo,
  };
}

export function errorFinSesion(fin: FinSesion, tipo: TipoSesionAuth = "web"): ErrorApi {
  return new ErrorApi(401, fin, mensajeFinSesion(fin, tipo));
}

/** Exige una sesión válida y deja el usuario en `req.usuario`; si no, 401 con el motivo. */
export function requiereSesion(pool: Pool): RequestHandler {
  return async (req, _res, next) => {
    const comprobacion = await comprobarSesion(pool, credencialDePeticion(req));
    if (!comprobacion.usuario) throw errorFinSesion(comprobacion.fin, comprobacion.tipo);
    req.usuario = comprobacion.usuario;
    next();
  };
}

/** Usuario de una petición que ya ha pasado por `requiereSesion`. */
export function usuarioDe(req: Request): UsuarioSesion {
  if (!req.usuario) throw errorFinSesion("sin_sesion");
  return req.usuario;
}

/**
 * Detrás de `requiereSesion`: solo deja pasar a un `admin`; a cualquier otra cuenta, `403 solo_admin` (ADR 0016). El
 * rol se lee de la base de datos en cada petición, junto con la sesión: un cambio de rol surte efecto al instante.
 */
export const requiereAdmin: RequestHandler = (req, _res, next) => {
  const usuario = usuarioDe(req);
  if (usuario.rol !== "admin") {
    registrarSeguridad("acceso_admin_denegado", { usuario: usuario.id, metodo: req.method, ruta: req.path });
    throw new ErrorApi(403, "solo_admin", "Esta parte de LTECH es solo para quien la administra. Vuelve al inicio.");
  }
  next();
};

// ---------------------------------------------------------------------------------------------------------
// Origen de las peticiones que cambian datos
// ---------------------------------------------------------------------------------------------------------

const METODOS_SEGUROS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Si la petición no lleva credenciales que un navegador mande por su cuenta: sin cabecera `Cookie` y con
 * `Authorization: Bearer`. Es la vía de la app. Un navegador nunca añade `Authorization` a una petición hacia otro
 * origen sin una comprobación previa (CORS) que la API no aprueba, así que quien la manda ya tiene el token: no hay
 * nada que falsificar (CSRF) y el `Origin` no protege de nada (ADR 0014). Con cualquier cookie sí se comprueba: hay
 * un navegador de por medio.
 */
export const sinCredencialesAmbientales = (req: Request): boolean => req.headers.cookie === undefined && traeBearer(req);

/** Lanza `403 origen_no_permitido` si la petición no trae un `Origin` de la lista. */
export function exigirOrigen(req: Request, permitidos: ReadonlySet<string>): void {
  const origen = req.get("origin");
  if (origen && permitidos.has(origen)) return;
  registrarSeguridad("origen_rechazado", { metodo: req.method, ruta: req.path, origen: origen ?? "ninguno" });
  throw new ErrorApi(
    403,
    "origen_no_permitido",
    "Esta petición no viene de la web de LTECH. Abre la aplicación desde su dirección habitual y vuelve a intentarlo.",
  );
}

/**
 * `POST /api/auth/entrar` y `POST /api/auth/registro` sin cookies comprueban el origen en la propia ruta: la app entra
 * (y crea su cuenta) sin `Origin`.
 */
export const RUTAS_ORIGEN_EN_LA_RUTA: ReadonlySet<string> = new Set(["/api/auth/entrar", "/api/auth/registro"]);

/**
 * Las peticiones que cambian datos solo se aceptan con un `Origin` de la lista: otra página abierta en el
 * mismo navegador no puede usarlas aunque la cookie viaje. Se suma a `SameSite=Lax` como segunda barrera.
 * Sin `Origin` tampoco: los navegadores lo mandan siempre en POST, PUT, PATCH y DELETE.
 *
 * Excepciones (ADR 0014 y 0017): las de la app (`sinCredencialesAmbientales`) y `POST /api/auth/entrar` y
 * `POST /api/auth/registro` sin cookies, que deciden en la ruta según el cliente (con `exigirOrigen` si no es la app).
 */
export function comprobarOrigen(origenesPermitidos: readonly string[]): RequestHandler {
  const permitidos = new Set(origenesPermitidos);
  return (req: Request, _res: Response, next: NextFunction) => {
    const decideLaRuta = req.method === "POST" && RUTAS_ORIGEN_EN_LA_RUTA.has(req.path) && req.headers.cookie === undefined;
    if (!METODOS_SEGUROS.has(req.method) && !sinCredencialesAmbientales(req) && !decideLaRuta) {
      exigirOrigen(req, permitidos);
    }
    next();
  };
}
