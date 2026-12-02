/**
 * Contraseñas, sesiones de usuario y protecciones de la autenticación (ADR 0004).
 *
 * - Contraseñas con scrypt (N=2^15, r=8, p=3), guardadas como `scrypt$N$r$p$sal$clave`.
 * - Sesión: token aleatorio de 32 bytes en la cookie `ltech_sesion`; en la base de datos, solo su SHA-256.
 *   Caduca tras 30 días sin uso y, siempre, a los 90 días de entrar. El uso se apunta como mucho cada minuto.
 * - Límite de intentos al entrar, en memoria, por (IP, correo), por IP y por correo (ADR 0010).
 * - Las peticiones que cambian datos exigen un `Origin` permitido.
 */
import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { Pool } from "./db.js";
import { ErrorApi } from "./errores.js";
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
const MAX_ENTRADAS = 10_000;
/** Cuánto se recuerda un par (IP, correo) que ha entrado bien. */
export const DIAS_PAR_CONOCIDO = 30;
const MS_PAR_CONOCIDO = DIAS_PAR_CONOCIDO * 86_400_000;

type Intentos = { fallos: number; ultimoFallo: number; bloqueadoHasta: number };

/**
 * Bloqueo temporal tras varios fallos, en memoria: sirve mientras haya una sola copia de la API (ADR 0010).
 *
 * - El par (IP, correo) se bloquea siempre a los 5 fallos: quien prueba contraseñas desde una IP solo se bloquea a
 *   sí mismo, durante 15 minutos.
 * - La IP (20 fallos contra cualquier correo) y el correo (50 fallos desde cualquier IP) frenan a quien prueba
 *   muchas cuentas o reparte el ataque. Pero no bloquean un **par conocido**: una IP desde la que ese correo ya
 *   entró bien en los últimos 30 días. Así nadie puede dejar fuera al dueño de forma indefinida con fallos desde
 *   su propia IP o desde muchas: desde su IP habitual, el dueño solo depende de sus propios 5 intentos.
 */
export class LimitadorIntentos {
  private intentos = new Map<string, Intentos>();
  /** `correo|ip` → hasta cuándo es conocido. */
  private conocidos = new Map<string, number>();

  constructor(private ahora: () => number = Date.now) {}

  private claves(correo: string, ip: string): [string, number][] {
    return [[`p:${correo}|${ip}`, LIMITES_INTENTOS.par], [`i:${ip}`, LIMITES_INTENTOS.ip], [`c:${correo}`, LIMITES_INTENTOS.correo]];
  }

  /** Si este correo ha entrado bien desde esta IP hace menos de 30 días. */
  esConocido(correo: string, ip: string): boolean {
    const clave = `${correo}|${ip}`;
    const hasta = this.conocidos.get(clave);
    if (hasta === undefined) return false;
    if (hasta <= this.ahora()) {
      this.conocidos.delete(clave);
      return false;
    }
    return true;
  }

  /** Apunta el par como conocido (al entrar bien o al crear la cuenta desde esa IP). */
  recordar(correo: string, ip: string): void {
    const clave = `${correo}|${ip}`;
    this.conocidos.delete(clave);
    // Tope de memoria: fuera el más antiguo (el orden del mapa es el de inserción).
    if (this.conocidos.size >= MAX_ENTRADAS) {
      const primero = this.conocidos.keys().next().value;
      if (primero !== undefined) this.conocidos.delete(primero);
    }
    this.conocidos.set(clave, this.ahora() + MS_PAR_CONOCIDO);
  }

  /** Las claves que pueden bloquear este intento: para un par conocido, solo la del propio par. */
  private clavesQueBloquean(correo: string, ip: string): [string, number][] {
    const claves = this.claves(correo, ip);
    return this.esConocido(correo, ip) ? claves.filter(([clave]) => clave.startsWith("p:")) : claves;
  }

  private actual(clave: string): Intentos | undefined {
    const entrada = this.intentos.get(clave);
    if (!entrada) return undefined;
    const ahora = this.ahora();
    // Se olvida al acabar el bloqueo o tras 15 minutos sin fallos.
    if ((entrada.bloqueadoHasta && entrada.bloqueadoHasta <= ahora) || (!entrada.bloqueadoHasta && ahora - entrada.ultimoFallo > MS_BLOQUEO)) {
      this.intentos.delete(clave);
      return undefined;
    }
    return entrada;
  }

  /** Milisegundos que quedan de bloqueo para este correo e IP; 0 si no está bloqueado. */
  restante(correo: string, ip: string): number {
    const ahora = this.ahora();
    return Math.max(0, ...this.clavesQueBloquean(correo, ip).map(([clave]) => (this.actual(clave)?.bloqueadoHasta ?? 0) - ahora));
  }

  /**
   * Reserva un intento antes de comprobar la contraseña: devuelve los ms de bloqueo si lo está (y no cuenta
   * nada); si no, cuenta ya el intento como fallo y devuelve 0. Así cientos de intentos a la vez no ven todos
   * el contador a cero mientras se calcula el hash.
   */
  empezar(correo: string, ip: string): number {
    const restante = this.restante(correo, ip);
    if (restante > 0) return restante;
    this.fallar(correo, ip);
    return 0;
  }

  private fallar(correo: string, ip: string): void {
    this.recortar();
    const ahora = this.ahora();
    for (const [clave, limite] of this.claves(correo, ip)) {
      const entrada = this.actual(clave) ?? { fallos: 0, ultimoFallo: ahora, bloqueadoHasta: 0 };
      entrada.fallos += 1;
      entrada.ultimoFallo = ahora;
      if (entrada.fallos >= limite) entrada.bloqueadoHasta = ahora + MS_BLOQUEO;
      // Se vuelve a insertar para que el orden del mapa sea el de la última actividad.
      this.intentos.delete(clave);
      this.intentos.set(clave, entrada);
    }
  }

  /**
   * Tras un acierto se olvidan los fallos de ese correo. Los de la IP no (solo se devuelve el intento
   * reservado): si no, quien tiene una cuenta podría vaciar su contador entrando y probar correos ajenos.
   */
  acertar(correo: string, ip: string): void {
    this.recordar(correo, ip);
    for (const [clave, limite] of this.claves(correo, ip)) {
      if (!clave.startsWith("i:")) {
        this.intentos.delete(clave);
        continue;
      }
      const entrada = this.actual(clave);
      if (!entrada) continue;
      entrada.fallos -= 1;
      if (entrada.fallos <= 0) this.intentos.delete(clave);
      else if (entrada.fallos < limite) entrada.bloqueadoHasta = 0;
    }
  }

  /** Limita la memoria sin borrar todos los bloqueos: primero lo caducado, luego lo más antiguo. */
  private recortar(): void {
    if (this.intentos.size < MAX_ENTRADAS) return;
    for (const clave of [...this.intentos.keys()]) this.actual(clave);
    for (const clave of this.intentos.keys()) {
      if (this.intentos.size < MAX_ENTRADAS * 0.9) break;
      this.intentos.delete(clave);
    }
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
export const DIAS_INACTIVIDAD = 30;
export const DIAS_MAXIMOS = 90;
/** El último uso se apunta como mucho una vez por minuto, para no escribir en cada petición. */
export const SEGUNDOS_ENTRE_APUNTES = 60;
/** Tras caducar, la sesión se guarda una semana más solo para poder decir por qué ya no vale. */
const DIAS_CONSERVAR_CADUCADAS = 7;

export type UsuarioSesion = { id: string; correo: string; nombre: string; creadoEn: string };

declare module "express-serve-static-core" {
  interface Request {
    /** Lo pone `requiereSesion`. */
    usuario?: UsuarioSesion;
  }
}

export const hashToken = (token: string): string => createHash("sha256").update(token).digest("hex");

/** Crea una sesión y devuelve el token que va en la cookie (en la base de datos solo queda su hash). */
export async function crearSesion(pool: Pick<Pool, "query">, usuarioId: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await pool.query(
    `INSERT INTO sesiones_auth (token_hash, usuario_id, caduca_en)
     VALUES ($1, $2, now() + make_interval(days => $3))`,
    [hashToken(token), usuarioId, DIAS_MAXIMOS],
  );
  return token;
}

export async function cerrarSesion(pool: Pick<Pool, "query">, token: string): Promise<void> {
  await pool.query("DELETE FROM sesiones_auth WHERE token_hash = $1", [hashToken(token)]);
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
    [DIAS_CONSERVAR_CADUCADAS, DIAS_INACTIVIDAD + DIAS_CONSERVAR_CADUCADAS],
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

/**
 * Token de sesión de la petición, solo si tiene la forma de uno nuestro (43 caracteres base64url). El nombre de la
 * cookie lo fija `crearApp` en `app.locals.cookieSesion`: con HTTPS solo vale la `__Host-`.
 */
export function tokenDePeticion(req: Request): string | undefined {
  const nombre = (req.app.locals.cookieSesion as string | undefined) ?? COOKIE_SESION;
  const token = leerCookie(req.headers.cookie, nombre);
  return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : undefined;
}

/** Por qué no hay sesión válida. Va como `codigo` en el 401. */
export type FinSesion = "sin_sesion" | "caducada" | "inactividad";
export const MENSAJES_FIN_SESION: Record<FinSesion, string> = {
  sin_sesion: "Inicia sesión para continuar.",
  caducada: "Tu sesión ha caducado. Vuelve a entrar.",
  inactividad: "Tu sesión se ha cerrado tras 30 días sin usarla. Vuelve a entrar.",
};

export type ComprobacionSesion = { usuario: UsuarioSesion; fin?: undefined } | { usuario?: undefined; fin: FinSesion };

/** Comprueba el token y, si hace más de un minuto del último apunte, apunta este uso. */
export async function comprobarSesion(pool: Pool, token: string | undefined): Promise<ComprobacionSesion> {
  if (!token) return { fin: "sin_sesion" };
  const tokenHash = hashToken(token);
  const { rows } = await pool.query<{
    id: string; correo: string; nombre: string; creado_en: Date;
    caducada: boolean; inactiva: boolean; apuntar: boolean;
  }>(
    `SELECT u.id, u.correo, u.nombre, u.creado_en,
       s.caduca_en <= now() AS caducada,
       s.ultimo_uso <= now() - make_interval(days => $2) AS inactiva,
       s.ultimo_uso <= now() - make_interval(secs => $3) AS apuntar
     FROM sesiones_auth s JOIN usuarios u ON u.id = s.usuario_id
     WHERE s.token_hash = $1`,
    [tokenHash, DIAS_INACTIVIDAD, SEGUNDOS_ENTRE_APUNTES],
  );
  const fila = rows[0];
  // Un token que no está: cerrada, de una cuenta borrada o purgada tras caducar hace tiempo.
  if (!fila || fila.caducada) return { fin: "caducada" };
  if (fila.inactiva) return { fin: "inactividad" };
  if (fila.apuntar) {
    // La condición repetida evita que varias peticiones a la vez escriban todas.
    await pool.query(
      `UPDATE sesiones_auth SET ultimo_uso = now()
       WHERE token_hash = $1 AND ultimo_uso <= now() - make_interval(secs => $2)`,
      [tokenHash, SEGUNDOS_ENTRE_APUNTES],
    );
  }
  return { usuario: { id: fila.id, correo: fila.correo, nombre: fila.nombre, creadoEn: fila.creado_en.toISOString() } };
}

export function errorFinSesion(fin: FinSesion): ErrorApi {
  return new ErrorApi(401, fin, MENSAJES_FIN_SESION[fin]);
}

/** Exige una sesión válida y deja el usuario en `req.usuario`; si no, 401 con el motivo. */
export function requiereSesion(pool: Pool): RequestHandler {
  return async (req, _res, next) => {
    const comprobacion = await comprobarSesion(pool, tokenDePeticion(req));
    if (!comprobacion.usuario) throw errorFinSesion(comprobacion.fin);
    req.usuario = comprobacion.usuario;
    next();
  };
}

/** Usuario de una petición que ya ha pasado por `requiereSesion`. */
export function usuarioDe(req: Request): UsuarioSesion {
  if (!req.usuario) throw errorFinSesion("sin_sesion");
  return req.usuario;
}

// ---------------------------------------------------------------------------------------------------------
// Origen de las peticiones que cambian datos
// ---------------------------------------------------------------------------------------------------------

const METODOS_SEGUROS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Las peticiones que cambian datos solo se aceptan con un `Origin` de la lista: otra página abierta en el
 * mismo navegador no puede usarlas aunque la cookie viaje. Se suma a `SameSite=Lax` como segunda barrera.
 * Sin `Origin` tampoco: los navegadores lo mandan siempre en POST, PUT, PATCH y DELETE.
 */
export function comprobarOrigen(origenesPermitidos: readonly string[]): RequestHandler {
  const permitidos = new Set(origenesPermitidos);
  return (req: Request, _res: Response, next: NextFunction) => {
    if (METODOS_SEGUROS.has(req.method)) {
      next();
      return;
    }
    const origen = req.get("origin");
    if (!origen || !permitidos.has(origen)) {
      registrarSeguridad("origen_rechazado", { metodo: req.method, ruta: req.path, origen: origen ?? "ninguno" });
      throw new ErrorApi(
        403,
        "origen_no_permitido",
        "Esta petición no viene de la web de LTECH. Abre la aplicación desde su dirección habitual y vuelve a intentarlo.",
      );
    }
    next();
  };
}
