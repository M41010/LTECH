/**
 * `/api/cuenta`: la cuenta propia (ADR 0016). Cambiar el nombre y la contraseña, exportar todos tus datos y borrar la
 * cuenta. Lo que pide la contraseña actual tiene su propio límite de intentos por cuenta: con una sesión robada no se
 * puede adivinar la contraseña a base de probar.
 */
import express, { type Request, type Response, type Router } from "express";
import { z } from "zod";
import {
  cerrarOtrasSesiones,
  credencialDePeticion,
  hashContrasena,
  type LimitadorIntentos,
  MINUTOS_BLOQUEO,
  nombreCookieSesion,
  requiereSesion,
  usuarioDe,
  type UsuarioSesion,
  verificarContrasena,
} from "../auth.js";
import { LONGITUD_MAXIMA_CONTRASENA, problemaContrasenaNueva } from "../contrasenas.js";
import { enTransaccion, type Pool } from "../db.js";
import { ErrorApi, errorDatosInvalidos, validar } from "../errores.js";
import { registrarErrorInterno, registrarSeguridad } from "../registro.js";
import { exportarCuenta, type Escritor } from "../servicios/exportacion.js";
import { aUsuario, BLOQUEO_CUENTAS, COLUMNAS_USUARIO, esquemaNombre, type FilaUsuario } from "./auth.js";

const contrasenaActual = z
  .string({ error: "Escribe tu contraseña actual." })
  .min(1, "Escribe tu contraseña actual.")
  .max(LONGITUD_MAXIMA_CONTRASENA, `La contraseña no puede pasar de ${LONGITUD_MAXIMA_CONTRASENA} caracteres.`);

const esquemaNombreCuenta = z.object({ nombre: esquemaNombre });
const esquemaCambioContrasena = z.object({
  actual: contrasenaActual,
  nueva: z
    .string({ error: "Escribe la contraseña nueva." })
    .min(1, "Escribe la contraseña nueva.")
    .max(LONGITUD_MAXIMA_CONTRASENA, `La contraseña no puede pasar de ${LONGITUD_MAXIMA_CONTRASENA} caracteres.`),
});
const esquemaBorrar = z.object({ contrasena: contrasenaActual });

export type OpcionesCuenta = {
  pool: Pool;
  /** Límite de intentos de la contraseña actual, por cuenta (5 fallos → 15 minutos). Distinto del de entrar. */
  limitador: LimitadorIntentos;
  cookieSegura: boolean;
};

/** El límite va solo por cuenta: el par, la «IP» y el «correo» del limitador son la misma clave. */
const claveLimite = (usuarioId: string) => `cuenta:${usuarioId}`;

export function crearRutasCuenta({ pool, limitador, cookieSegura }: OpcionesCuenta): Router {
  const router = express.Router();
  router.use(requiereSesion(pool));
  const nombreCookie = nombreCookieSesion(cookieSegura);

  /**
   * Comprueba la contraseña actual con su límite de intentos. Un fallo es `403 contrasena_incorrecta` (no 401: la
   * sesión sigue valiendo y la web no debe mandar a «Entrar»), con el mensaje en el campo del formulario.
   */
  const exigirContrasena = async (usuario: UsuarioSesion, contrasena: string, campo: string) => {
    const clave = claveLimite(usuario.id);
    const bloqueoMs = await limitador.empezar(clave, clave);
    if (bloqueoMs > 0) {
      registrarSeguridad("cuenta_bloqueada_temporalmente", { usuario: usuario.id });
      const segundos = Math.ceil(bloqueoMs / 1000);
      throw new ErrorApi(
        429,
        "demasiados_intentos",
        `Demasiados intentos con una contraseña equivocada. Espera ${Math.ceil(segundos / 60)} minutos (como mucho ${MINUTOS_BLOQUEO}) y vuelve a probar.`,
        undefined,
        { "Retry-After": String(segundos) },
      );
    }
    const { rows } = await pool.query<{ hash_contrasena: string }>("SELECT hash_contrasena FROM usuarios WHERE id = $1", [usuario.id]);
    const hash = rows[0]?.hash_contrasena;
    if (!hash || !(await verificarContrasena(contrasena, hash))) {
      registrarSeguridad("contrasena_actual_fallida", { usuario: usuario.id });
      throw new ErrorApi(403, "contrasena_incorrecta", "La contraseña actual no es correcta. Revísala e inténtalo otra vez.", {
        [campo]: "No es tu contraseña actual.",
      });
    }
    await limitador.acertar(clave, clave, usuario.id);
  };

  router.patch("/", async (req, res) => {
    const { nombre } = validar(esquemaNombreCuenta, req.body);
    const { rows } = await pool.query<FilaUsuario>(`UPDATE usuarios SET nombre = $2 WHERE id = $1 RETURNING ${COLUMNAS_USUARIO}`, [
      usuarioDe(req).id,
      nombre,
    ]);
    if (!rows[0]) throw new ErrorApi(401, "caducada", "Tu sesión ha caducado. Vuelve a entrar.");
    res.json({ usuario: aUsuario(rows[0]) });
  });

  /** Cambia la contraseña y cierra todas las demás sesiones (web y app); la de esta petición sigue abierta. */
  router.put("/contrasena", async (req, res) => {
    const usuario = usuarioDe(req);
    const { actual, nueva } = validar(esquemaCambioContrasena, req.body);
    // La política antes que la contraseña actual: un fallo de forma no gasta un intento.
    const problema = nueva === actual ? "La contraseña nueva es igual a la actual. Elige otra." : problemaContrasenaNueva(nueva, usuario);
    if (problema) throw errorDatosInvalidos({ nueva: problema });
    await exigirContrasena(usuario, actual, "actual");
    const hash = await hashContrasena(nueva);
    const cerradas = await enTransaccion(pool, async (cliente) => {
      await cliente.query("UPDATE usuarios SET hash_contrasena = $2 WHERE id = $1", [usuario.id, hash]);
      return cerrarOtrasSesiones(cliente, usuario.id, credencialDePeticion(req));
    });
    registrarSeguridad("contrasena_cambiada", { usuario: usuario.id, cerradas });
    res.json({ sesionesCerradas: cerradas });
  });

  /**
   * Todos tus datos, descifrados, en un JSON que se descarga (`Content-Disposition: attachment`). Se escribe por
   * partes: si algo falla a mitad, la conexión se corta (el archivo queda incompleto y no es JSON válido) en vez de
   * acabar con un JSON que parezca completo.
   */
  router.get("/exportacion", async (req, res) => {
    const usuario = usuarioDe(req);
    const fecha = new Date().toISOString().slice(0, 10);
    res.status(200).set({
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="ltech-mis-datos-${fecha}.json"`,
    });
    registrarSeguridad("datos_exportados", { usuario: usuario.id });
    // Una sola foto de la base de datos (REPEATABLE READ, solo lectura): lo que cambie mientras se escribe no la
    // deja a medias entre dos estados.
    const cliente = await pool.connect();
    try {
      await cliente.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      await exportarCuenta(cliente, usuario.id, escritorDe(res));
      await cliente.query("COMMIT");
      res.end();
    } catch (error) {
      await cliente.query("ROLLBACK").catch(() => undefined);
      if (!res.destroyed) registrarErrorInterno(error, { metodo: req.method, ruta: "/api/cuenta/exportacion" });
      res.locals.codigoError = "exportacion_incompleta";
      res.destroy();
    } finally {
      cliente.release();
    }
  });

  /**
   * Borra la cuenta y todo lo suyo (perfiles, sesiones, mensajes, errores, tarjetas, evaluaciones, sesiones de la web
   * y de la app, uso de la IA y de la voz, invitaciones que creó o usó), en cascada. Quien administra no puede
   * borrarse si es el único admin y quedan otras cuentas: se quedarían sin nadie que invite.
   */
  router.delete("/", async (req: Request, res: Response) => {
    const usuario = usuarioDe(req);
    const { contrasena } = validar(esquemaBorrar, req.body);
    await exigirContrasena(usuario, contrasena, "contrasena");
    await enTransaccion(pool, async (cliente) => {
      // El mismo bloqueo que las altas: nadie se da de alta como «primera cuenta» mientras se borra la última.
      await cliente.query("SELECT pg_advisory_xact_lock($1)", [BLOQUEO_CUENTAS]);
      const { rows } = await cliente.query<{ rol: string; otros_admin: number; otras: number }>(
        `SELECT rol,
           (SELECT count(*)::int FROM usuarios WHERE id <> $1 AND rol = 'admin') AS otros_admin,
           (SELECT count(*)::int FROM usuarios WHERE id <> $1) AS otras
         FROM usuarios WHERE id = $1`,
        [usuario.id],
      );
      const fila = rows[0];
      if (!fila) return; // Ya estaba borrada (otra pestaña): el resultado es el mismo.
      if (fila.rol === "admin" && fila.otros_admin === 0 && fila.otras > 0) {
        throw new ErrorApi(
          409,
          "ultimo_admin",
          `Eres la única persona que administra LTECH y hay ${fila.otras} ${fila.otras === 1 ? "cuenta más" : "cuentas más"}: si borras la tuya, nadie podrá invitar ni ver la lista. Pide antes que se borren las demás.`,
        );
      }
      await cliente.query("DELETE FROM usuarios WHERE id = $1", [usuario.id]);
    });
    registrarSeguridad("cuenta_borrada", { usuario: usuario.id, rol: usuario.rol });
    res.clearCookie(nombreCookie, { httpOnly: true, sameSite: "lax", secure: cookieSegura, path: "/" });
    res.status(204).end();
  });

  return router;
}

/** Escribe en la respuesta respetando la contrapresión; si el cliente se ha ido, lanza para dejar de leer la base de datos. */
function escritorDe(res: Response): Escritor {
  return async (texto) => {
    if (res.destroyed || res.writableEnded) throw new Error("El cliente ha cerrado la conexión");
    if (res.write(texto)) return;
    await new Promise<void>((resolve, reject) => {
      const alDrenar = () => {
        res.off("close", alCerrar);
        resolve();
      };
      const alCerrar = () => {
        res.off("drain", alDrenar);
        reject(new Error("El cliente ha cerrado la conexión"));
      };
      res.once("drain", alDrenar);
      res.once("close", alCerrar);
    });
  };
}
