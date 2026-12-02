/**
 * IP real del cliente para la API (ADR 0010). Se carga antes que Next.js:
 *
 *   node --require ./ip-real.cjs server.js        (imagen de producción, ver Dockerfile)
 *   NODE_OPTIONS="--require /app/ip-real.cjs"     (imagen de desarrollo)
 *
 * Next.js reenvía /api/* a la API con un rewrite que copia las cabeceras de la petición tal cual: un
 * `X-Forwarded-For` inventado por el cliente llegaría a la API. Y si el cliente no lo manda, Next no lo añade en
 * ese reenvío (comprobado con Next 16.4: tampoco desde `proxy.ts`, que ve el valor del cliente si lo hay y no la
 * IP del socket). Así que se hace aquí, antes de que Next vea la petición: se borran `X-Forwarded-For`,
 * `X-Real-IP` y `Forwarded` y se pone `X-Forwarded-For` con la IP de quien abre la conexión. La API solo cree esa
 * cabecera si la conexión le llega de la red de Docker o de loopback (`PROXIES_DE_CONFIANZA`).
 */
"use strict";

// Archivo CommonJS cargado con --require antes que Next: aquí require es la forma de importar.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const http = require("node:http");

/** Cabeceras de IP que solo puede escribir esta web, nunca el cliente. */
const CABECERAS_DE_IP = ["x-forwarded-for", "x-real-ip", "forwarded"];

/** IP de quien abre la conexión, sin el prefijo `::ffff:` de una IPv4 vista desde un socket IPv6. */
function ipDelSocket(req) {
  const ip = (req.socket && req.socket.remoteAddress) || "";
  return ip.startsWith("::ffff:") ? ip.slice(7) : ip;
}

/** Descarta lo que diga el cliente sobre su IP y pone la del socket. */
function fijarIpReal(req) {
  for (const cabecera of CABECERAS_DE_IP) delete req.headers[cabecera];
  const ip = ipDelSocket(req);
  if (ip) req.headers["x-forwarded-for"] = ip;
}

/** Cada servidor HTTP que se cree (el de Next) arregla la cabecera antes que cualquier otro manejador. */
const crearServidorOriginal = http.createServer;
http.createServer = function crearServidor(...argumentos) {
  const servidor = crearServidorOriginal.apply(this, argumentos);
  servidor.prependListener("request", fijarIpReal);
  servidor.prependListener("upgrade", fijarIpReal);
  return servidor;
};

module.exports = { fijarIpReal, ipDelSocket, CABECERAS_DE_IP };
