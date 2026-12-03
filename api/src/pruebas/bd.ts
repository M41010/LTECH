/**
 * Utilidades de las pruebas de integración: una base de datos real (TEST_DATABASE_URL) que se vacía antes de
 * cada bloque, y la app escuchando en un puerto libre para hablarle con fetch.
 */
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { crearApp, type OpcionesApp } from "../app.js";
import { LimitadorIntentos, type OpcionesLimitador } from "../auth.js";
import { crearPool, type Pool } from "../db.js";
import { crearProveedorFalso } from "../ia/falso.js";

export const URL_BD_PRUEBAS = process.env.TEST_DATABASE_URL;
/** Para `describe(..., { skip })`: las pruebas con base de datos solo corren si hay una. */
export const SIN_BD = URL_BD_PRUEBAS ? false : "TEST_DATABASE_URL no está definida";

export const ORIGEN = "http://localhost:3000";

export function poolPruebas(): Pool {
  if (!URL_BD_PRUEBAS) throw new Error("Falta TEST_DATABASE_URL");
  return crearPool(URL_BD_PRUEBAS);
}

/** Borra todo el esquema: cada bloque de pruebas empieza de cero. */
export async function vaciarBaseDatos(pool: Pool): Promise<void> {
  await pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
}

export type Servidor = {
  url: string;
  /** fetch a la API con el Origin permitido y JSON. */
  pedir: (ruta: string, opciones?: { metodo?: string; cuerpo?: unknown; cookie?: string; origen?: string | null; señal?: AbortSignal }) => Promise<Response>;
  cerrar: () => Promise<void>;
};

/**
 * Un limitador de intentos con su propio espacio en la tabla `limites`: empieza de cero aunque la base de datos ya
 * tenga intentos de otras pruebas (como antes, cuando cada uno vivía en memoria). Para comprobar que se comparten,
 * pasa el mismo `espacio` a dos.
 */
export function limitadorDePrueba(pool: Pool, opciones: OpcionesLimitador = {}): LimitadorIntentos {
  return new LimitadorIntentos(pool, { espacio: `prueba${randomBytes(6).toString("hex")}`, ...opciones });
}

/**
 * «Adelanta el reloj» `ms` para las filas de `limites` cuya clave empieza por `prefijo` (el espacio de un limitador o
 * un grupo de huecos): los límites usan el reloj de la base de datos (`now()`, ADR 0019), así que en vez de mover el
 * reloj se mueven sus caducidades hacia atrás. Es lo mismo para todo lo que miran las consultas.
 */
export async function adelantarLimites(pool: Pool, prefijo: string, ms: number): Promise<void> {
  await pool.query("UPDATE limites SET caduca_en = caduca_en - $2::float8 * interval '1 millisecond' WHERE starts_with(clave, $1)", [prefijo, ms]);
}

/**
 * Sin `ia`, el proveedor falso (sin red). Sin limitadores, unos nuevos (`limitadorDePrueba`). Sin
 * `peticionesAuthPorMinuto`, un escudo que no molesta (las pruebas entran muchas veces desde 127.0.0.1); las del
 * escudo lo bajan.
 */
export async function levantar(opciones: Omit<OpcionesApp, "ia"> & Partial<Pick<OpcionesApp, "ia">>): Promise<Servidor> {
  const servidor = crearApp({
    limitador: limitadorDePrueba(opciones.pool),
    limitadorCuenta: limitadorDePrueba(opciones.pool),
    peticionesAuthPorMinuto: 100_000,
    ...opciones,
    ia: opciones.ia ?? crearProveedorFalso(),
  }).listen(0);
  await new Promise<void>((resolve) => servidor.once("listening", resolve));
  const url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
  return {
    url,
    pedir: (ruta, { metodo = "GET", cuerpo, cookie, origen = ORIGEN, señal } = {}) => {
      const cabeceras: Record<string, string> = {};
      if (cuerpo !== undefined) cabeceras["content-type"] = "application/json";
      if (cookie) cabeceras.cookie = cookie;
      if (origen) cabeceras.origin = origen;
      return fetch(`${url}${ruta}`, {
        method: metodo,
        headers: cabeceras,
        signal: señal,
        body: cuerpo === undefined ? undefined : typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo),
      });
    },
    cerrar: () => new Promise((resolve) => {
      servidor.closeAllConnections();
      servidor.close(() => resolve());
    }),
  };
}

/** `nombre=valor` de la cookie de sesión de una respuesta, para mandarla en la siguiente petición. */
export function cookieDe(respuesta: Response): string {
  const cabecera = respuesta.headers.getSetCookie().find((c) => /^(__Host-)?ltech_sesion=[^;]/.test(c));
  if (!cabecera) throw new Error("La respuesta no trae la cookie ltech_sesion");
  return cabecera.split(";")[0] ?? "";
}
