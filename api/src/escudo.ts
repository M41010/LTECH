/**
 * Escudo delante de `/api/auth` (ADR 0019, «Revisión de seguridad»): como mucho N peticiones por minuto y por IP, en
 * memoria, con un cubo de fichas (se rellena poco a poco, así que una ráfaga corta cabe y un goteo constante no).
 *
 * No sustituye al límite de intentos (en PostgreSQL, el que manda): solo evita que una sola IP mande cientos de
 * intentos por segundo y cada uno cueste una consulta a la base de datos (y, si no está bloqueado, una transacción y
 * un scrypt). Por eso puede vivir en memoria: con un reinicio o con varias copias de la API deja pasar algo más, y
 * lo que pase sigue contando en la base de datos.
 *
 * Solo cuenta las peticiones que cambian algo (`POST`, etc.: entrar, registrarse, salir); `GET /api/auth/yo` y
 * `estado-registro` no cuestan un intento y la web los pide a menudo. La IP es la de `req.ip` (la real, ADR 0010).
 */
import type { RequestHandler } from "express";
import { ErrorApi } from "./errores.js";

/** Peticiones por minuto y por IP a `/api/auth` (las que cambian algo). Holgado para una persona; corto para un script. */
export const PETICIONES_AUTH_POR_MINUTO = 30;
/** IP que se recuerdan a la vez como mucho: acota la memoria aunque el ataque venga de muchas direcciones. */
export const MAX_IP_ESCUDO = 10_000;

type Cubo = { fichas: number; ultimo: number };

export type OpcionesEscudo = { porMinuto?: number; maxIps?: number; ahora?: () => number };

export function crearEscudoPorIp({ porMinuto = PETICIONES_AUTH_POR_MINUTO, maxIps = MAX_IP_ESCUDO, ahora = Date.now }: OpcionesEscudo = {}): RequestHandler {
  const porMs = porMinuto / 60_000;
  const cubos = new Map<string, Cubo>();

  const rellenar = (cubo: Cubo, t: number) => {
    cubo.fichas = Math.min(porMinuto, cubo.fichas + (t - cubo.ultimo) * porMs);
    cubo.ultimo = t;
  };

  /** Olvida los cubos llenos (equivalen a uno nuevo) y, si aun así no cabe, los más antiguos. */
  const hacerSitio = (t: number) => {
    for (const [ip, cubo] of cubos) {
      if (cubo.fichas + (t - cubo.ultimo) * porMs >= porMinuto) cubos.delete(ip);
    }
    for (const ip of cubos.keys()) {
      if (cubos.size < maxIps) break;
      cubos.delete(ip);
    }
  };

  return (req, _res, next) => {
    if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") {
      next();
      return;
    }
    const t = ahora();
    const ip = req.ip ?? req.socket.remoteAddress ?? "desconocida";
    let cubo = cubos.get(ip);
    if (cubo) {
      rellenar(cubo, t);
    } else {
      if (cubos.size >= maxIps) hacerSitio(t);
      cubo = { fichas: porMinuto, ultimo: t };
      cubos.set(ip, cubo);
    }
    if (cubo.fichas < 1) {
      const segundos = Math.max(1, Math.ceil((1 - cubo.fichas) / porMs / 1000));
      next(
        new ErrorApi(
          429,
          "demasiadas_peticiones",
          `Demasiadas peticiones seguidas desde tu conexión. Espera ${segundos} segundos y vuelve a intentarlo.`,
          undefined,
          { "Retry-After": String(segundos) },
        ),
      );
      return;
    }
    cubo.fichas -= 1;
    next();
  };
}
