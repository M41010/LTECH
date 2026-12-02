/**
 * `/api/auth`: registro, entrar, salir, quién soy y si el registro está abierto (docs/API.md, ADR 0004).
 */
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

/** Bloqueo consultivo del registro: dos altas a la vez no pueden ser las dos «la primera cuenta». */
const BLOQUEO_REGISTRO = 0x17ec4002;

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

const esquemaRegistro = z.object({
  correo,
  nombre: z
    .string({ error: "Indica tu nombre." })
    .trim()
    .min(1, "Indica tu nombre.")
    .max(100, "El nombre no puede pasar de 100 caracteres."),
  contrasena,
});

// Al entrar no se valida el formato del correo: un correo mal escrito es simplemente uno que no existe.
// `cliente: "movil"` (la app): el token va en el cuerpo y no hay cookie (ADR 0014). Sin indicar, la web.
const esquemaEntrar = z.object({
  correo: z.string({ error: "Indica tu correo." }).trim().min(1, "Indica tu correo.").max(254, "El correo es demasiado largo."),
  contrasena,
  cliente: z.enum(["web", "movil"], { error: "El cliente debe ser «web» o «movil»." }).default("web"),
});

/** IP del cliente: la real si llega de la web (PROXIES_DE_CONFIANZA, ADR 0010), sin el `::ffff:` de una IPv4. */
const ipDe = (req: Request): string => (req.ip ?? "").replace(/^::ffff:/, "");

type FilaUsuario ={ id: string; correo: string; nombre: string; creado_en: Date };
const aUsuario = (f: FilaUsuario): UsuarioSesion => ({
  id: f.id,
  correo: f.correo,
  nombre: f.nombre,
  creadoEn: f.creado_en.toISOString(),
});

export type OpcionesAuth = {
  pool: Pool;
  limitador: LimitadorIntentos;
  registroAbierto: boolean;
  cookieSegura: boolean;
  /** Para `POST /entrar` desde la web, que comprueba el `Origin` aquí (ver `comprobarOrigen`). */
  origenesPermitidos: readonly string[];
};

export function crearRutasAuth({ pool, limitador, registroAbierto, cookieSegura, origenesPermitidos }: OpcionesAuth): Router {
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

  /** Abierto si la configuración lo dice o si todavía no hay ninguna cuenta (la primera la crea el dueño). */
  const registroDisponible = async (consulta: Pick<Pool, "query"> = pool) => {
    if (registroAbierto) return true;
    const { rows } = await consulta.query("SELECT 1 FROM usuarios LIMIT 1");
    return rows.length === 0;
  };

  router.get("/estado-registro", async (_req, res) => {
    res.json({ abierto: await registroDisponible() });
  });

  const errorRegistroCerrado = () => {
    registrarSeguridad("registro_rechazado", { motivo: "registro_cerrado" });
    return new ErrorApi(403, "registro_cerrado", "El registro de cuentas nuevas está cerrado. Si ya tienes cuenta, entra con ella.");
  };

  router.post("/registro", async (req, res) => {
    // Primero, sin gastar un scrypt: con el registro cerrado no se hace ningún trabajo.
    if (!(await registroDisponible())) throw errorRegistroCerrado();
    const datos = validar(esquemaRegistro, req.body);
    // La política se comprueba antes de mirar la base de datos.
    const problema = problemaContrasenaNueva(datos.contrasena, datos);
    if (problema) throw errorDatosInvalidos({ contrasena: problema });
    const hash = await hashContrasena(datos.contrasena);

    const usuario = await enTransaccion(pool, async (cliente) => {
      await cliente.query("SELECT pg_advisory_xact_lock($1)", [BLOQUEO_REGISTRO]);
      // Otra vez, ya con el bloqueo: entre tanto puede haberse creado la primera cuenta.
      if (!(await registroDisponible(cliente))) throw errorRegistroCerrado();
      const { rows } = await cliente.query<FilaUsuario>(
        `INSERT INTO usuarios (correo, nombre, hash_contrasena) VALUES ($1, $2, $3)
         ON CONFLICT (correo) DO NOTHING
         RETURNING id, correo, nombre, creado_en`,
        [datos.correo, datos.nombre, hash],
      );
      const fila = rows[0];
      if (!fila) {
        throw new ErrorApi(409, "correo_en_uso", "Ya hay una cuenta con este correo. Entra con ella o usa otro correo.");
      }
      return aUsuario(fila);
    });

    await revocarAnterior(req);
    // Quien crea la cuenta desde esta IP es su dueño: el par ya es conocido para el límite de intentos.
    limitador.recordar(usuario.correo, ipDe(req));
    const token = await crearSesion(pool, usuario.id);
    registrarSeguridad("cuenta_creada", { usuario: usuario.id });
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
    const bloqueoMs = limitador.empezar(email, ip);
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
      "SELECT id, correo, nombre, creado_en, hash_contrasena FROM usuarios WHERE correo = $1",
      [email],
    );
    const fila = rows[0];
    // Con o sin cuenta se calcula un scrypt: el tiempo de respuesta no dice si el correo existe.
    const valida = await verificarContrasena(datos.contrasena, fila?.hash_contrasena ?? (await obtenerHashFicticio()));
    if (!fila || !valida) {
      registrarSeguridad("acceso_fallido", evento);
      throw new ErrorApi(401, "credenciales_invalidas", "El correo o la contraseña no son correctos. Revísalos e inténtalo otra vez.");
    }
    limitador.acertar(email, ip);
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
