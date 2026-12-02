import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { describe, it } from "node:test";
import { cifrar, crearCifrador, descifrar, iniciarCifrado, leerClaveCifrado, MENSAJE_CLAVE_INVALIDA } from "./cifrado.js";

const clave = randomBytes(32);
const { cifrar: cifrarCon, descifrar: descifrarCon } = crearCifrador(clave);

describe("cifrado de transcripciones (AES-256-GCM)", () => {
  it("ida y vuelta, también con acentos, emojis y texto vacío", () => {
    for (const texto of ["I have went to the office yesterday.", "¿Qué tal? Ça va très bien 🇮🇪", "", "x".repeat(10_000)]) {
      assert.equal(descifrarCon(cifrarCon(texto)), texto);
    }
  });

  it("guarda el formato v1:<nonce>:<cifrado+etiqueta> y no deja ver el texto", () => {
    const valor = cifrarCon("my secret plans");
    assert.match(valor, /^v1:[A-Za-z0-9+/]+=*:[A-Za-z0-9+/]+=*$/);
    const [, nonce, datos] = valor.split(":");
    assert.equal(Buffer.from(nonce ?? "", "base64").length, 12);
    assert.equal(Buffer.from(datos ?? "", "base64").length, "my secret plans".length + 16);
    assert.ok(!valor.includes("secret"));
  });

  it("usa un nonce distinto cada vez: el mismo texto da valores distintos", () => {
    const valores = new Set(Array.from({ length: 50 }, () => cifrarCon("hola")));
    assert.equal(valores.size, 50);
    const nonces = new Set([...valores].map((v) => v.split(":")[1]));
    assert.equal(nonces.size, 50);
  });

  it("detecta la manipulación del texto cifrado, del nonce o de la etiqueta", () => {
    const valor = cifrarCon("present perfect vs past simple");
    const [version, nonce = "", datos = ""] = valor.split(":");
    const cambiarByte = (b64: string, posicion: number) => {
      const bytes = Buffer.from(b64, "base64");
      bytes[posicion] = (bytes[posicion] ?? 0) ^ 0x01;
      return bytes.toString("base64");
    };
    const datosLen = Buffer.from(datos, "base64").length;
    for (const manipulado of [
      `${version}:${nonce}:${cambiarByte(datos, 0)}`,
      `${version}:${nonce}:${cambiarByte(datos, datosLen - 1)}`,
      `${version}:${cambiarByte(nonce, 0)}:${datos}`,
    ]) {
      assert.throws(() => descifrarCon(manipulado), /manipulado o se cifró con otra clave/);
    }
  });

  it("no descifra con otra clave", () => {
    const otro = crearCifrador(randomBytes(32));
    assert.throws(() => otro.descifrar(cifrarCon("hola")), /otra clave/);
  });

  it("rechaza formatos desconocidos o incompletos", () => {
    for (const valor of ["hola", "v2:abc:def", "v1:abc", "v1::", `v1:${randomBytes(12).toString("base64")}:AAAA`]) {
      assert.throws(() => descifrarCon(valor), /formato desconocido|incompleto/, valor);
    }
  });

  it("solo acepta una clave de exactamente 32 bytes en base64", () => {
    const buena = randomBytes(32).toString("base64");
    assert.equal(leerClaveCifrado(buena).length, 32);
    assert.equal(leerClaveCifrado(` ${buena}\n`).length, 32);
    for (const mala of ["", "corta", randomBytes(16).toString("base64"), randomBytes(33).toString("base64"), `${buena.slice(0, -2)}!!`]) {
      assert.throws(() => leerClaveCifrado(mala), { message: MENSAJE_CLAVE_INVALIDA }, mala);
    }
    assert.throws(() => crearCifrador(randomBytes(31)), { message: MENSAJE_CLAVE_INVALIDA });
  });

  it("las funciones de la aplicación usan la clave iniciada al arrancar", () => {
    iniciarCifrado(clave);
    assert.equal(descifrar(cifrar("grand, thanks")), "grand, thanks");
    assert.equal(descifrarCon(cifrar("grand, thanks")), "grand, thanks");
  });
});
