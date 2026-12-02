import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { describe, it } from "node:test";
import { crearCifrador, iniciarCifrado } from "./cifrado.js";
import { ETIQUETA_HUELLA_CORREO, huellaCorreo, lineaRegistro } from "./registro.js";

describe("registros", () => {
  it("la huella del correo es un HMAC con una clave derivada de CLAVE_CIFRADO, no un SHA-256 sin clave", () => {
    const clave = randomBytes(32);
    iniciarCifrado(clave);
    const huella = huellaCorreo("Lucia@Ejemplo.test ");
    assert.match(huella, /^[0-9a-f]{16}$/);
    assert.equal(huellaCorreo("lucia@ejemplo.test"), huella, "normaliza el correo");
    assert.notEqual(huellaCorreo("otra@ejemplo.test"), huella);
    // Quien lea el registro no puede calcularla sin la clave.
    assert.notEqual(createHash("sha256").update("lucia@ejemplo.test").digest("hex").slice(0, 16), huella);
    // Es exactamente HMAC-SHA-256 con la clave derivada por HKDF con su propia etiqueta.
    const derivada = crearCifrador(clave).derivar(ETIQUETA_HUELLA_CORREO);
    assert.equal(createHmac("sha256", derivada).update("lucia@ejemplo.test").digest("hex").slice(0, 16), huella);
    // Con otra clave, otra huella.
    iniciarCifrado(randomBytes(32));
    assert.notEqual(huellaCorreo("lucia@ejemplo.test"), huella);
  });

  it("nunca escribe campos prohibidos ni saltos de línea", () => {
    const linea = JSON.parse(lineaRegistro("prueba", { correo: "a@b.test", token: "x", ruta: "/a\nfalsa" })) as Record<string, unknown>;
    assert.equal(linea.correo, undefined);
    assert.equal(linea.token, undefined);
    assert.equal(linea.ruta, "/a falsa");
  });
});
