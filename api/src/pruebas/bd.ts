/**
 * Utilidades de las pruebas de integración: una base de datos real (TEST_DATABASE_URL) que se vacía antes de
 * cada bloque, y la app escuchando en un puerto libre para hablarle con fetch.
 */
import type { AddressInfo } from "node:net";
import { crearApp, type OpcionesApp } from "../app.js";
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

/** Sin `ia`, el proveedor falso (sin red). */
export async function levantar(opciones: Omit<OpcionesApp, "ia"> & Partial<Pick<OpcionesApp, "ia">>): Promise<Servidor> {
  const servidor = crearApp({ ...opciones, ia: opciones.ia ?? crearProveedorFalso() }).listen(0);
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
