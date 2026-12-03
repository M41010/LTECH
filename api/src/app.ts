/**
 * Crea la aplicación Express sin abrir ningún puerto: `server.ts` la pone a escuchar y las pruebas la usan
 * directamente.
 */
import type { Server } from "node:http";
import { DIAS_REEVALUACION_POR_DEFECTO } from "@nucleo/reevaluacion";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { comprobarOrigen, LimitadorIntentos, nombreCookieSesion } from "./auth.js";
import { esEsperaDeConexionAgotada, type Pool } from "./db.js";
import { crearEscudoPorIp, PETICIONES_AUTH_POR_MINUTO } from "./escudo.js";
import { camposDeZod, cuerpoError, ErrorApi } from "./errores.js";
import { registrarErrorInterno, registrarPeticion } from "./registro.js";
import { crearRutasAdmin } from "./rutas/admin.js";
import { crearRutasAuth } from "./rutas/auth.js";
import { crearRutasCuenta } from "./rutas/cuenta.js";
import { LIMITES_IA_POR_DEFECTO, LimitesIA, type OpcionesLimitesIA, RECURSO_VOZ } from "./ia/limites.js";
import { crearRutasCapacidades, crearRutasVoz, type DependenciasVoz, MAX_BYTES_AUDIO_POR_DEFECTO } from "./rutas/voz.js";
import { crearServicioVoz, type ServicioVoz } from "./voz/servicio.js";
import type { ProveedorIA } from "./ia/proveedor.js";
import { crearRutasIdiomas } from "./rutas/idiomas.js";
import { crearRutasPerfiles } from "./rutas/perfiles.js";
import { crearRutasSesiones } from "./rutas/sesiones.js";
import { type Dependencias, MENSAJES_CONTEXTO_POR_DEFECTO } from "./servicios/sesiones.js";
import { crearRutasTarjetas } from "./rutas/tarjetas.js";

// Mensajes de validación de zod en español para lo que no tenga uno propio.
z.config(z.locales.es());

export type OpcionesApp = {
  pool: Pool;
  origenesPermitidos: readonly string[];
  registroAbierto?: boolean;
  /** TOKEN_PRIMERA_CUENTA (ADR 0016): si está, la primera cuenta solo se crea con él. */
  tokenPrimeraCuenta?: string | null;
  cookieSegura?: boolean;
  /** Desde dónde se cree X-Forwarded-For (PROXIES_DE_CONFIANZA, ADR 0010); vacía o sin poner, de ningún sitio. */
  proxiesDeConfianza?: readonly string[];
  limitador?: LimitadorIntentos;
  /** Límite de intentos de la contraseña actual en `/api/cuenta` (cambiarla, borrar la cuenta), por cuenta. */
  limitadorCuenta?: LimitadorIntentos;
  /** Escudo en memoria delante de `/api/auth`: peticiones por minuto y por IP (ADR 0019, «Revisión de seguridad»). */
  peticionesAuthPorMinuto?: number;
  /** Proveedor de IA del tutor (ADR 0001). */
  ia: ProveedorIA;
  /** Sesiones analizadas seguidas sin aparecer para dar un error por superado (ADR 0005). */
  erroresSesionesParaSuperar?: number;
  /** Días entre una evaluación y la reevaluación siguiente (REEVALUACION_DIAS, ADR 0015). */
  diasReevaluacion?: number;
  /** Límites de uso de la IA por usuario (IA_LLAMADAS_DIARIAS, IA_CONCURRENCIA_POR_USUARIO, IA_MENSAJES_CONTEXTO). */
  limitesIA?: Partial<OpcionesLimitesIA & { mensajesContexto: number }>;
  /** Servicio de voz (ADR 0013). Sin él, la voz está desactivada. */
  voz?: ServicioVoz;
  /** Límites de voz por usuario (VOZ_PETICIONES_DIARIAS; a la vez, como mucho 2) y tamaño máximo del audio. */
  limitesVoz?: Partial<OpcionesLimitesIA>;
  maxBytesAudio?: number;
};

/** Peticiones de voz a la vez por usuario: un dictado y una lectura en voz alta (el servicio las atiende por turnos). */
export const VOZ_CONCURRENCIA_POR_USUARIO = 2;
export const VOZ_PETICIONES_DIARIAS_POR_DEFECTO = 600;

/** HSTS con `COOKIE_SEGURA=1`: un año. Sin `includeSubDomains`, para no imponer HTTPS a otros servicios del dominio. */
export const HSTS = "max-age=31536000";

/** Ruta sin query para el registro de peticiones: la query podría llevar datos. */
const rutaSinQuery = (req: Request) => req.originalUrl.split("?")[0] ?? "";

export function crearApp({
  pool,
  origenesPermitidos,
  registroAbierto = false,
  tokenPrimeraCuenta = null,
  cookieSegura = false,
  proxiesDeConfianza = [],
  limitador,
  limitadorCuenta,
  peticionesAuthPorMinuto = PETICIONES_AUTH_POR_MINUTO,
  ia,
  erroresSesionesParaSuperar = 5,
  diasReevaluacion = DIAS_REEVALUACION_POR_DEFECTO,
  limitesIA = {},
  voz = crearServicioVoz(null),
  limitesVoz = {},
  maxBytesAudio = MAX_BYTES_AUDIO_POR_DEFECTO,
}: OpcionesApp): Express {
  const app = express();
  app.disable("x-powered-by");
  // X-Forwarded-For solo se cree si la conexión llega de una dirección de confianza (en Docker, la web, que pone
  // la IP del socket: web/ip-real.cjs). Nunca `true`: entonces lo podría escribir cualquier cliente.
  app.set("trust proxy", proxiesDeConfianza.length ? [...proxiesDeConfianza] : false);
  // Nombre de la cookie de sesión (con HTTPS, `__Host-ltech_sesion`); lo lee `credencialDePeticion`.
  app.locals.cookieSesion = nombreCookieSesion(cookieSegura);

  // Registro de cada petición al terminar: método, ruta, estado, duración y código de error. Nada más.
  app.use((req, res, next) => {
    const inicio = process.hrtime.bigint();
    res.on("finish", () => {
      const ruta = rutaSinQuery(req);
      // Las comprobaciones de salud de Docker (cada 10 s) solo se apuntan si fallan.
      if (ruta === "/api/salud" && res.statusCode === 200) return;
      registrarPeticion({
        metodo: req.method,
        ruta,
        estado: res.statusCode,
        ms: Math.round(Number(process.hrtime.bigint() - inicio) / 1e5) / 10,
        codigo: res.locals.codigoError as string | undefined,
      });
    });
    next();
  });

  // Cabeceras de seguridad básicas: es una API JSON, nada se debe interpretar ni enmarcar.
  app.use((_req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
      "Cache-Control": "no-store",
    });
    // Con HTTPS, que el navegador no vuelva a intentar HTTP (las respuestas de /api/* no pasan por las cabeceras
    // de next.config, así que la API pone la suya).
    if (cookieSegura) res.set("Strict-Transport-Security", HSTS);
    next();
  });

  app.use(comprobarOrigen(origenesPermitidos));
  app.use(express.json({ limit: "16kb" }));

  app.get("/api/salud", async (_req, res) => {
    try {
      await pool.query("SELECT 1");
      res.json({ estado: "ok" });
    } catch {
      res.status(503).json(cuerpoError("base_de_datos_no_disponible", "La base de datos no responde. Revisa el contenedor db."));
    }
  });

  // Los límites van en la tabla `limites` (ADR 0019): cada uno en su espacio, compartidos por todas las copias.
  limitador ??= new LimitadorIntentos(pool);
  limitadorCuenta ??= new LimitadorIntentos(pool, { espacio: "cuenta" });
  // Antes que el límite de intentos: una sola IP no puede mandar cientos de intentos por segundo a la base de datos.
  app.use("/api/auth", crearEscudoPorIp({ porMinuto: peticionesAuthPorMinuto }));
  app.use("/api/auth", crearRutasAuth({ pool, limitador, registroAbierto, tokenPrimeraCuenta, cookieSegura, origenesPermitidos }));
  app.use("/api/cuenta", crearRutasCuenta({ pool, limitador: limitadorCuenta, cookieSegura }));
  app.use("/api/admin", crearRutasAdmin(pool));
  app.use("/api/idiomas", crearRutasIdiomas(pool));
  const dependencias: Dependencias = {
    pool,
    ia,
    erroresSesionesParaSuperar,
    limitesIA: new LimitesIA(pool, { ...LIMITES_IA_POR_DEFECTO, ...limitesIA }),
    mensajesContexto: limitesIA.mensajesContexto ?? MENSAJES_CONTEXTO_POR_DEFECTO,
    diasReevaluacion,
  };
  app.use("/api/perfiles", crearRutasPerfiles(dependencias));
  const dependenciasVoz: DependenciasVoz = {
    pool,
    voz,
    limitesVoz: new LimitesIA(
      pool,
      { llamadasDiarias: VOZ_PETICIONES_DIARIAS_POR_DEFECTO, concurrencia: VOZ_CONCURRENCIA_POR_USUARIO, ...limitesVoz },
      undefined,
      RECURSO_VOZ,
    ),
    maxBytesAudio,
  };
  app.use("/api/capacidades", crearRutasCapacidades(dependenciasVoz));
  // Antes que las de sesiones: el audio va crudo (no JSON) y sus rutas no chocan con las de sesiones.ts.
  app.use("/api/sesiones", crearRutasVoz(dependenciasVoz));
  app.use("/api/sesiones", crearRutasSesiones(dependencias));
  app.use("/api/tarjetas", crearRutasTarjetas(pool));

  app.use((_req, _res, next) => {
    next(new ErrorApi(404, "no_encontrado", "Esta dirección de la API no existe. Revisa la ruta y el método."));
  });

  // Respuesta con la forma de docs/API.md. Los detalles internos solo van al registro.
  app.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
    const respuesta = aRespuesta(error);
    if (!respuesta || esEsperaDeConexionAgotada(error)) {
      registrarErrorInterno(error, { metodo: req.method, ruta: rutaSinQuery(req) });
    }
    const { estado, cuerpo, cabeceras } = respuesta ?? {
      estado: 500,
      cuerpo: cuerpoError("error_interno", "Algo ha fallado en el servidor. Inténtalo de nuevo en un momento."),
    };
    res.locals.codigoError = cuerpo.error.codigo;
    if (res.headersSent) return;
    if (cabeceras) res.set(cabeceras);
    res.status(estado).json(cuerpo);
  });

  return app;
}

type Respuesta = { estado: number; cuerpo: ReturnType<typeof cuerpoError>; cabeceras?: Record<string, string> };

/** Los errores esperados y su respuesta; undefined si es un error interno. */
function aRespuesta(error: unknown): Respuesta | undefined {
  if (error instanceof ErrorApi) {
    return { estado: error.estado, cuerpo: cuerpoError(error.codigo, error.message, error.campos), cabeceras: error.cabeceras };
  }
  // El pool no ha dado una conexión en MS_ESPERA_CONEXION: la base de datos está saturada o no responde.
  if (esEsperaDeConexionAgotada(error)) {
    return {
      estado: 503,
      cuerpo: cuerpoError("base_de_datos_no_disponible", "La base de datos está saturada o no responde. Espera unos segundos y vuelve a intentarlo."),
      cabeceras: { "Retry-After": "5" },
    };
  }
  if (error instanceof z.ZodError) {
    return {
      estado: 400,
      cuerpo: cuerpoError("datos_invalidos", "Hay datos que no son válidos. Revisa los campos marcados.", camposDeZod(error)),
    };
  }
  // Errores del lector de JSON de Express (body-parser).
  const tipo = (error as { type?: unknown } | null)?.type;
  if (tipo === "entity.parse.failed") {
    return { estado: 400, cuerpo: cuerpoError("datos_invalidos", "El cuerpo de la petición no es JSON válido.") };
  }
  if (tipo === "entity.too.large") {
    return { estado: 413, cuerpo: cuerpoError("datos_invalidos", "La petición es demasiado grande.") };
  }
  if (tipo === "encoding.unsupported" || tipo === "charset.unsupported") {
    return { estado: 415, cuerpo: cuerpoError("datos_invalidos", "Envía el cuerpo como JSON en UTF-8.") };
  }
  return undefined;
}

/**
 * Cuánto mantiene la API abierta una conexión sin uso. La web reenvía /api por conexiones que reutiliza: si la
 * API cierra una justo cuando la web manda otra petición por ella, esa petición falla. Debe superar el tiempo
 * que la web guarda las conexiones.
 */
export const MS_MANTENER_CONEXION = 65_000;

/** Mensaje claro cuando la API no puede abrir su puerto (ocupado, reservado por Hyper-V en Windows, sin permiso). */
export function mensajeErrorPuerto(error: unknown, puerto: number): string {
  const codigo = (error as { code?: unknown } | null)?.code;
  const motivo =
    codigo === "EADDRINUSE"
      ? "ya lo está usando otro proceso"
      : codigo === "EACCES"
        ? "el sistema no deja usarlo (en Windows, Hyper-V suele reservar 4281–4780)"
        : `error ${typeof codigo === "string" ? codigo : "desconocido"}`;
  return `La API no puede escuchar en el puerto ${puerto}: ${motivo}. Cambia PORT o libera el puerto y vuelve a arrancar.`;
}

export function mantenerConexiones<T extends Server>(servidor: T): T {
  servidor.keepAliveTimeout = MS_MANTENER_CONEXION;
  servidor.headersTimeout = MS_MANTENER_CONEXION + 1000;
  return servidor;
}
