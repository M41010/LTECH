/**
 * `/api/auth`: registro (con invitación o como primera cuenta), entrar, salir, quién soy y si el registro está abierto
 * (docs/API.md, ADR 0004 y 0016).
 */
import { createHash, timingSafeEqual } from "node:crypto";
import type { Rol } from "@nucleo/tipos";
import express, { type CookieOptions, type Request, type Response, type Router } from "express";
import { z } from "zod";
import {
  cerrarSesion,
  comprobarSesion,
  cerrarTodasLasSesiones,
  credencialDePeticion,
  nombreCookieSesion,
  crearSesion,
  DIAS_MAXIMOS,
  errorFinSesion,
  exigirOrigen,
  hashContrasena,
  type LimitadorIntentos,
  MINUTOS_BLOQUEO,
  normalizarCorreo,
  obtenerHashFicticio,
  type TipoSesionAuth,
  type UsuarioSesion,
  verificarContrasena,
} from "../auth.js";
import { LONGITUD_MAXIMA_CONTRASENA, problemaContrasenaNueva } from "../contrasenas.js";
import { enTransaccion, type Pool } from "../db.js";
import { ErrorApi, errorDatosInvalidos, validar } from "../errores.js";
import { huellaCorreo, registrarSeguridad } from "../registro.js";
import { comprobarCorreoInvitado, invitacionUsable, type InvitacionValida, usarInvitacion } from "../servicios/invitaciones.js";

/** Bloqueo consultivo de las altas y bajas: dos altas a la vez no pueden ser las dos «la primera cuenta». */
export const BLOQUEO_CUENTAS = 0x17ec4002;

const correo = z
  .string({ error: "Indica tu correo." })
  .trim()
  .toLowerCase()
  .max(254, "El correo es demasiado largo.")
  .pipe(z.email({ error: "Escribe un correo válido, como nombre@ejemplo.com." }));

const contrasena = z
  .string({ error: "Indica la contraseña." })
  .min(1, "Indica la contraseña.")
  .max(LONGITUD_MAXIMA_CONTRASENA, `La contraseña no puede pasar de ${LONGITUD_MAXIMA_CONTRASENA} caracteres.`);

export const esquemaNombre = z
  .string({ error: "Indica tu nombre." })
  .trim()
  .min(1, "Indica tu nombre.")
  .max(100, "El nombre no puede pasar de 100 caracteres.");

const textoOpcional = (maximo: number, mensaje: string) =>
  z
    .string({ error: mensaje })
    .trim()
    .max(maximo, mensaje)
    .optional()
    .transform((v) => (v ? v : undefined));

const esquemaRegistro = z.object({
  correo,
  nombre: esquemaNombre,
  contrasena,
  /** El token del enlace `…/registro?invitacion=…` (ADR 0016). */
  invitacion: textoOpcional(100, "La invitación no es válida: copia el enlace entero."),
  /** TOKEN_PRIMERA_CUENTA, solo para la primera cuenta si está configurado. */
  tokenPrimeraCuenta: textoOpcional(200, "El código no es válido."),
  /** `"movil"` (la app): el token va en el cuerpo y no hay cookie, como al entrar (ADR 0014 y 0017). */
  cliente: z.enum(["web", "movil"], { error: "El cliente debe ser «web» o «movil»." }).default("web"),
});

const esquemaComprobarInvitacion = z.object({
  invitacion: z.string({ error: "Falta la invitación." }).trim().min(1, "Falta la invitación.").max(100, "La invitación no es válida."),
});

// Al entrar no se valida el formato del correo: un correo mal escrito es simplemente uno que no existe.
// `cliente: "movil"` (la app): el token va en el cuerpo y no hay cookie (ADR 0014). Sin indicar, la web.
const esquemaEntrar = z.object({
  correo: z.string({ error: "Indica tu correo." }).trim().min(1, "Indica tu correo.").max(254, "El correo es demasiado largo."),
  contrasena,
  cliente: z.enum(["web", "movil"], { error: "El cliente debe ser «web» o «movil»." }).default("web"),
});

/** IP del cliente: la real si llega de la web (PROXIES_DE_CONFIANZA, ADR 0010), sin el `::ffff:` de una IPv4. */
export const ipDe = (req: Request): string => (req.ip ?? "").replace(/^::ffff:/, "");

export type FilaUsuario = { id: string; correo: string; nombre: string; rol: Rol; creado_en: Date };
export const COLUMNAS_USUARIO = "id, correo, nombre, rol, creado_en";
export const aUsuario = (f: FilaUsuario): UsuarioSesion => ({
  id: f.id,
  correo: f.correo,
  nombre: f.nombre,
  rol: f.rol,
  creadoEn: f.creado_en.toISOString(),
});

/** Compara dos textos en tiempo constante (sus SHA-256: así también da igual la longitud). */
function mismoTexto(a: string, b: string): boolean {
  const huella = (t: string) => createHash("sha256").update(t, "utf8").digest();
  return timingSafeEqual(huella(a), huella(b));
}

/** Clave del límite de intentos del código de la primera cuenta: cuenta como un «correo» más (ADR 0010). */
const CLAVE_PRIMERA_CUENTA = "#primera-cuenta";

export type OpcionesAuth = {
  pool: Pool;
  limitador: LimitadorIntentos;
  registroAbierto: boolean;
  /** TOKEN_PRIMERA_CUENTA (ADR 0016); null si la primera cuenta no lo necesita. */
  tokenPrimeraCuenta: string | null;
  cookieSegura: boolean;
  /** Para `POST /entrar` desde la web, que comprueba el `Origin` aquí (ver `comprobarOrigen`). */
  origenesPermitidos: readonly string[];
};

/** Cómo se puede dar de alta ahora una cuenta: es la primera, el registro está abierto o hace falta invitación. */
type ModoRegistro = "primera" | "abierto" | "invitacion";

export function crearRutasAuth({ pool, limitador, registroAbierto, tokenPrimeraCuenta, cookieSegura, origenesPermitidos }: OpcionesAuth): Router {
  const router = express.Router();
  const permitidos = new Set(origenesPermitidos);
  const opcionesCookie: CookieOptions = { httpOnly: true, sameSite: "lax", secure: cookieSegura, path: "/" };
  // Con HTTPS, __Host-ltech_sesion (ver nombreCookieSesion).
  const nombreCookie = nombreCookieSesion(cookieSegura);

  const ponerCookie = (res: Response, token: string) =>
    res.cookie(nombreCookie, token, { ...opcionesCookie, maxAge: DIAS_MAXIMOS * 86_400_000 });

  /**
   * Al entrar (o crear una cuenta) con una cookie de sesión anterior en el navegador, esa sesión se cierra: no
   * queda un token válido huérfano que nadie va a usar (y que alguien podría haber copiado).
   */
  const revocarAnterior = async (req: Request) => {
    const anterior = credencialDePeticion(req);
    if (anterior) await cerrarSesion(pool, anterior);
  };

  const modoRegistro = async (consulta: Pick<Pool, "query"> = pool): Promise<ModoRegistro> => {
    const { rows } = await consulta.query("SELECT 1 FROM usuarios LIMIT 1");
    if (rows.length === 0) return "primera";
    return registroAbierto ? "abierto" : "invitacion";
  };

  /**
   * `abierto`: cualquiera puede crear una cuenta sin nada más (REGISTRO_ABIERTO=1, o la primera cuenta sin
   * TOKEN_PRIMERA_CUENTA). `primeraCuenta`: aún no hay ninguna. `pideToken`: la primera cuenta necesita el código.
   * Con una invitación se puede crear cuenta aunque `abierto` sea `false`.
   */
  router.get("/estado-registro", async (_req, res) => {
    const modo = await modoRegistro();
    const pideToken = modo === "primera" && tokenPrimeraCuenta !== null;
    res.json({ abierto: modo === "abierto" || (modo === "primera" && !pideToken), primeraCuenta: modo === "primera", pideToken });
  });

  /** Si una invitación se puede usar y para qué correo es: la web lo pregunta antes de enseñar el formulario. */
  router.post("/invitacion", async (req, res) => {
    const { invitacion } = validar(esquemaComprobarInvitacion, req.body);
    const valida = await invitacionUsable(pool, invitacion);
    res.json({ invitacion: { correo: valida.correo, caducaEn: valida.caducaEn } });
  });

  const errorRegistroCerrado = () => {
    registrarSeguridad("registro_rechazado", { motivo: "registro_cerrado" });
    return new ErrorApi(
      403,
      "registro_cerrado",
      "El registro de cuentas nuevas está cerrado: hace falta una invitación. Si ya tienes cuenta, entra con ella.",
    );
  };

  const errorTokenPrimeraCuenta = (bloqueoMs = 0) => {
    registrarSeguridad("registro_rechazado", { motivo: bloqueoMs ? "token_primera_cuenta_bloqueado" : "token_primera_cuenta" });
    if (bloqueoMs > 0) {
      const segundos = Math.ceil(bloqueoMs / 1000);
      return new ErrorApi(
        429,
        "demasiados_intentos",
        `Demasiados intentos con el código. Espera ${Math.ceil(segundos / 60)} minutos (como mucho ${MINUTOS_BLOQUEO}) y vuelve a probar.`,
        undefined,
        { "Retry-After": String(segundos) },
      );
    }
    return new ErrorApi(403, "token_primera_cuenta", "La primera cuenta necesita el código de TOKEN_PRIMERA_CUENTA (está en el .env del servidor).", {
      tokenPrimeraCuenta: "El código no es correcto. Cópialo de TOKEN_PRIMERA_CUENTA, en el .env del servidor.",
    });
  };

  /**
   * Lo que se puede comprobar sin calcular un scrypt ni escribir nada: con el registro cerrado y sin invitación, o
   * con una invitación que no vale, no se hace ningún trabajo. Se repite dentro de la transacción (ya con el bloqueo).
   */
  const comprobarAlta = async (
    consulta: Pick<Pool, "query">,
    datos: { correo: string; invitacion?: string | undefined; tokenPrimeraCuenta?: string | undefined },
    ip: string,
    bloquear: boolean,
  ): Promise<{ modo: ModoRegistro; invitacion: InvitacionValida | null }> => {
    const modo = await modoRegistro(consulta);
    // Con una invitación siempre se comprueba (y se usa), también con el registro abierto.
    const invitacion = datos.invitacion ? await invitacionUsable(consulta, datos.invitacion, bloquear) : null;
    if (invitacion) comprobarCorreoInvitado(invitacion, datos.correo);
    if (modo === "invitacion" && !invitacion) throw errorRegistroCerrado();
    // La primera cuenta con TOKEN_PRIMERA_CUENTA: el código o una invitación de la consola (quien la tiene ya
    // tiene acceso al servidor). El intento cuenta en el límite de entrar, con el código como «correo» (ADR 0010);
    // dentro de la transacción (`bloquear`) solo se repite la comparación.
    if (modo === "primera" && tokenPrimeraCuenta !== null && !invitacion) {
      const bloqueoMs = bloquear ? 0 : await limitador.empezar(CLAVE_PRIMERA_CUENTA, ip);
      if (bloqueoMs > 0) throw errorTokenPrimeraCuenta(bloqueoMs);
      if (!datos.tokenPrimeraCuenta || !mismoTexto(datos.tokenPrimeraCuenta, tokenPrimeraCuenta)) throw errorTokenPrimeraCuenta();
      if (!bloquear) await limitador.acertar(CLAVE_PRIMERA_CUENTA, ip);
    }
    return { modo, invitacion };
  };

  router.post("/registro", async (req, res) => {
    const cuerpo = (req.body ?? {}) as { invitacion?: unknown; cliente?: unknown };
    // Como al entrar: la web (o cualquier petición con cookies) necesita el `Origin`; la app no (ADR 0017).
    if (cuerpo.cliente !== "movil" || req.headers.cookie !== undefined) exigirOrigen(req, permitidos);
    // Después, sin gastar un scrypt ni validar nada: con el registro cerrado y sin invitación no se hace ningún trabajo.
    if (!cuerpo.invitacion && (await modoRegistro()) === "invitacion") throw errorRegistroCerrado();
    const datos = validar(esquemaRegistro, req.body);
    const ip = ipDe(req);
    await comprobarAlta(pool, datos, ip, false);
    // La política se comprueba antes de escribir nada.
    const problema = problemaContrasenaNueva(datos.contrasena, datos);
    if (problema) throw errorDatosInvalidos({ contrasena: problema });
    const hash = await hashContrasena(datos.contrasena);

    const { usuario, invitacion } = await enTransaccion(pool, async (cliente) => {
      await cliente.query("SELECT pg_advisory_xact_lock($1)", [BLOQUEO_CUENTAS]);
      // Otra vez, ya con el bloqueo: entre tanto puede haberse creado la primera cuenta o usado la invitación.
      const { modo, invitacion } = await comprobarAlta(cliente, datos, ip, true);
      const rol: Rol = modo === "primera" ? "admin" : "alumno";
      const { rows } = await cliente.query<FilaUsuario>(
        `INSERT INTO usuarios (correo, nombre, hash_contrasena, rol) VALUES ($1, $2, $3, $4)
         ON CONFLICT (correo) DO NOTHING
         RETURNING ${COLUMNAS_USUARIO}`,
        [datos.correo, datos.nombre, hash, rol],
      );
      const fila = rows[0];
      if (!fila) {
        throw new ErrorApi(409, "correo_en_uso", "Ya hay una cuenta con este correo. Entra con ella o usa otro correo.");
      }
      if (invitacion) await usarInvitacion(cliente, invitacion.id, fila.id);
      return { usuario: aUsuario(fila), invitacion };
    });

    await revocarAnterior(req);
    // Quien crea la cuenta desde esta IP es su dueño: el par ya es conocido para el límite de intentos.
    await limitador.recordar(usuario.correo, ip, usuario.id);
    const token = await crearSesion(pool, usuario.id, datos.cliente);
    registrarSeguridad("cuenta_creada", { usuario: usuario.id, rol: usuario.rol, invitacion: invitacion?.id, cliente: datos.cliente });
    if (datos.cliente === "movil") {
      // Como al entrar desde la app: el token va en el cuerpo, sin cookie.
      res.status(201).json({ usuario, token });
      return;
    }
    ponerCookie(res, token);
    res.status(201).json({ usuario });
  });

  router.post("/entrar", async (req: Request, res) => {
    const datos = validar(esquemaEntrar, req.body);
    const tipo: TipoSesionAuth = datos.cliente;
    /*
     * La app entra sin `Origin` y sin cookies: el token vuelve en el cuerpo, que otra web no puede leer, y no se
     * crea ninguna credencial que el navegador vaya a mandar solo, así que no hay CSRF de inicio de sesión. Con
     * cookies hay un navegador de por medio y se exige, como en la web (ADR 0014).
     */
    if (tipo === "web" || req.headers.cookie !== undefined) exigirOrigen(req, permitidos);
    const email = normalizarCorreo(datos.correo);
    const ip = ipDe(req);
    const evento = { cuenta: huellaCorreo(email), ip };

    // El intento cuenta como fallo desde ya; si acierta, se devuelve.
    const bloqueoMs = await limitador.empezar(email, ip);
    if (bloqueoMs > 0) {
      registrarSeguridad("acceso_bloqueado", evento);
      const segundos = Math.ceil(bloqueoMs / 1000);
      throw new ErrorApi(
        429,
        "demasiados_intentos",
        `Demasiados intentos fallidos. Espera ${Math.ceil(segundos / 60)} minutos (como mucho ${MINUTOS_BLOQUEO}) y vuelve a probar.`,
        undefined,
        { "Retry-After": String(segundos) },
      );
    }

    const { rows } = await pool.query<FilaUsuario & { hash_contrasena: string }>(
      `SELECT ${COLUMNAS_USUARIO}, hash_contrasena FROM usuarios WHERE correo = $1`,
      [email],
    );
    const fila = rows[0];
    // Con o sin cuenta se calcula un scrypt: el tiempo de respuesta no dice si el correo existe.
    const valida = await verificarContrasena(datos.contrasena, fila?.hash_contrasena ?? (await obtenerHashFicticio()));
    if (!fila || !valida) {
      registrarSeguridad("acceso_fallido", evento);
      throw new ErrorApi(401, "credenciales_invalidas", "El correo o la contraseña no son correctos. Revísalos e inténtalo otra vez.");
    }
    await limitador.acertar(email, ip, fila.id);
    await revocarAnterior(req);
    const token = await crearSesion(pool, fila.id, tipo);
    registrarSeguridad("acceso_correcto", { ...evento, usuario: fila.id, cliente: tipo });
    if (tipo === "movil") {
      // La app lo guarda en el almacén cifrado del teléfono y lo manda como `Authorization: Bearer`.
      res.json({ usuario: aUsuario(fila), token });
      return;
    }
    ponerCookie(res, token);
    res.json({ usuario: aUsuario(fila) });
  });

  /** Cierra la sesión de la petición (cookie o `Bearer`). Sin sesión válida también responde 204. */
  router.post("/salir", async (req, res) => {
    const credencial = credencialDePeticion(req);
    if (credencial) await cerrarSesion(pool, credencial);
    res.clearCookie(nombreCookie, opcionesCookie);
    res.status(204).end();
  });

  /** Cierra todas las sesiones del usuario, en todos los dispositivos (también esta). */
  router.post("/salir-de-todo", async (req, res) => {
    const comprobacion = await comprobarSesion(pool, credencialDePeticion(req));
    if (!comprobacion.usuario) throw errorFinSesion(comprobacion.fin, comprobacion.tipo);
    const cerradas = await cerrarTodasLasSesiones(pool, comprobacion.usuario.id);
    registrarSeguridad("sesiones_cerradas", { usuario: comprobacion.usuario.id, cerradas });
    res.clearCookie(nombreCookie, opcionesCookie);
    res.status(204).end();
  });

  router.get("/yo", async (req, res) => {
    const comprobacion = await comprobarSesion(pool, credencialDePeticion(req));
    if (!comprobacion.usuario) throw errorFinSesion(comprobacion.fin, comprobacion.tipo);
    res.json({ usuario: comprobacion.usuario });
  });

  return router;
}
