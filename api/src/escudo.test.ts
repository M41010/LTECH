import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Request, Response } from "express";
import { crearEscudoPorIp } from "./escudo.js";
import { ErrorApi } from "./errores.js";

/** Pasa una petición por el escudo y devuelve el error con el que la para (o null si la deja pasar). */
function pasar(escudo: ReturnType<typeof crearEscudoPorIp>, ip: string, method = "POST"): ErrorApi | null {
  let resultado: ErrorApi | null | undefined;
  void escudo({ ip, method, socket: {} } as unknown as Request, {} as Response, (error?: unknown) => {
    resultado = error instanceof ErrorApi ? error : null;
  });
  assert.notEqual(resultado, undefined, "el escudo siempre llama a next");
  return resultado ?? null;
}

describe("escudo por IP de /api/auth", () => {
  it("deja una ráfaga del tamaño del cubo, para la siguiente con 429 y Retry-After, y se rellena con el tiempo", () => {
    let ahora = 0;
    const escudo = crearEscudoPorIp({ porMinuto: 3, ahora: () => ahora });
    for (let i = 0; i < 3; i++) assert.equal(pasar(escudo, "203.0.113.1"), null);
    const parada = pasar(escudo, "203.0.113.1");
    assert.equal(parada?.estado, 429);
    assert.equal(parada?.codigo, "demasiadas_peticiones");
    assert.equal(parada?.cabeceras?.["Retry-After"], "20");
    // Otra IP no comparte cubo y los GET no cuentan.
    assert.equal(pasar(escudo, "203.0.113.2"), null);
    assert.equal(pasar(escudo, "203.0.113.1", "GET"), null);
    // Una ficha cada 20 s.
    ahora += 20_000;
    assert.equal(pasar(escudo, "203.0.113.1"), null);
    assert.equal(pasar(escudo, "203.0.113.1")?.estado, 429);
  });

  it("recuerda como mucho maxIps direcciones, empezando por olvidar los cubos llenos", () => {
    let ahora = 0;
    const escudo = crearEscudoPorIp({ porMinuto: 2, maxIps: 3, ahora: () => ahora });
    pasar(escudo, "10.0.0.1");
    pasar(escudo, "10.0.0.1");
    assert.equal(pasar(escudo, "10.0.0.1")?.estado, 429);
    // Muchas IP nuevas: la memoria no crece, y la IP que gastó su cubo hace poco sigue parada mientras haya sitio.
    pasar(escudo, "10.0.0.2");
    pasar(escudo, "10.0.0.3");
    ahora += 1000;
    assert.equal(pasar(escudo, "10.0.0.1")?.estado, 429);
    for (let i = 4; i < 50; i++) assert.equal(pasar(escudo, `10.0.0.${i}`), null);
  });
});
