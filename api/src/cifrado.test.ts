import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import {
  CIFRADAS,
  cifrar,
  COLUMNAS_CIFRADAS,
  crearCifrador,
  datosAsociados,
  derivarClave,
  descifrar,
  iniciarCifrado,
  leerClaveCifrado,
  MENSAJE_CLAVE_INVALIDA,
  type Ubicacion,
} from "./cifrado.js";

const clave = randomBytes(32);
const { cifrar: cifrarCon, descifrar: descifrarCon, cifrarV1, derivar } = crearCifrador(clave);
const aqui: Ubicacion = { tabla: "mensajes_sesion", columna: "contenido", id: "0b9c5a52-6f0e-4d7e-9a43-1e2f3a4b5c6d" };

describe("cifrado de transcripciones (AES-256-GCM)", () => {
  it("ida y vuelta, también con acentos, emojis y texto vacío", () => {
    for (const texto of ["I have went to the office yesterday.", "¿Qué tal? Ça va très bien 🇮🇪", "", "x".repeat(10_000)]) {
      assert.equal(descifrarCon(cifrarCon(texto, aqui), aqui), texto);
    }
  });

  it("guarda el formato v2:<nonce>:<cifrado+etiqueta> y no deja ver el texto", () => {
    const valor = cifrarCon("my secret plans", aqui);
    assert.match(valor, /^v2:[A-Za-z0-9+/]+=*:[A-Za-z0-9+/]+=*$/);
    const [, nonce, datos] = valor.split(":");
    assert.equal(Buffer.from(nonce ?? "", "base64").length, 12);
    assert.equal(Buffer.from(datos ?? "", "base64").length, "my secret plans".length + 16);
    assert.ok(!valor.includes("secret"));
  });

  it("usa un nonce distinto cada vez: el mismo texto da valores distintos", () => {
    const valores = new Set(Array.from({ length: 50 }, () => cifrarCon("hola", aqui)));
    assert.equal(valores.size, 50);
    const nonces = new Set([...valores].map((v) => v.split(":")[1]));
    assert.equal(nonces.size, 50);
  });

  it("detecta la manipulación del texto cifrado, del nonce o de la etiqueta", () => {
    const valor = cifrarCon("present perfect vs past simple", aqui);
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
      // Quitar el AAD haciéndolo pasar por v1 tampoco sirve.
      `v1:${nonce}:${datos}`,
    ]) {
      assert.throws(() => descifrarCon(manipulado, aqui), /manipulado/);
    }
  });

  it("un valor movido a otra fila, otra columna u otra tabla no se descifra (AAD)", () => {
    const valor = cifrarCon("Mi proyecto secreto", aqui);
    for (const otro of [
      { ...aqui, id: randomUUID() },
      { ...aqui, columna: "contenido_b" },
      { ...aqui, tabla: "sesiones" },
    ]) {
      assert.throws(() => descifrarCon(valor, otro), /se ha movido de sitio/, JSON.stringify(otro));
    }
    // Las columnas de la aplicación, igual: el dicho de un error no vale como su corrección ni en otro error.
    iniciarCifrado(clave);
    const id = randomUUID();
    const dicho = CIFRADAS.errorDicho.cifrar(id, "I work here since 2019");
    assert.equal(CIFRADAS.errorDicho.descifrar(id, dicho), "I work here since 2019");
    assert.throws(() => CIFRADAS.errorCorreccion.descifrar(id, dicho), /se ha movido de sitio/);
    assert.throws(() => CIFRADAS.errorDicho.descifrar(randomUUID(), dicho), /se ha movido de sitio/);
    assert.throws(() => CIFRADAS.aparicionDicho.descifrar(id, dicho), /se ha movido de sitio/);
  });

  it("sigue leyendo el formato v1 (sin AAD)", () => {
    const antiguo = cifrarV1("grand, thanks");
    assert.match(antiguo, /^v1:/);
    assert.equal(descifrarCon(antiguo, aqui), "grand, thanks");
    assert.equal(descifrarCon(antiguo, { ...aqui, id: randomUUID() }), "grand, thanks");
  });

  it("no descifra con otra clave", () => {
    const otro = crearCifrador(randomBytes(32));
    assert.throws(() => otro.descifrar(cifrarCon("hola", aqui), aqui), /otra clave/);
    assert.throws(() => otro.descifrar(cifrarV1("hola"), aqui), /otra clave/);
  });

  it("rechaza formatos desconocidos o incompletos", () => {
    for (const valor of ["hola", "v3:abc:def", "v2:abc", "v1::", `v2:${randomBytes(12).toString("base64")}:AAAA`]) {
      assert.throws(() => descifrarCon(valor, aqui), /formato desconocido|incompleto/, valor);
    }
  });

  it("los datos asociados son tabla:columna:id y no admiten nombres raros", () => {
    assert.equal(datosAsociados(aqui).toString(), `mensajes_sesion:contenido:${aqui.id}`);
    assert.throws(() => datosAsociados({ ...aqui, tabla: "a:b" }), /no válida/);
    assert.throws(() => datosAsociados({ ...aqui, id: "" }), /no válida/);
  });

  it("todas las columnas cifradas tienen nombres SQL válidos y no se repiten", () => {
    const nombres = COLUMNAS_CIFRADAS.map((c) => `${c.tabla}.${c.columna}`);
    assert.equal(new Set(nombres).size, nombres.length);
    for (const c of COLUMNAS_CIFRADAS) {
      for (const nombre of [c.tabla, c.columna, c.columnaId]) assert.match(nombre, /^[a-z_]+$/);
    }
  });

  it("deriva con HKDF claves distintas por etiqueta y distintas de la de cifrado", () => {
    const a = derivar("huella-correo");
    assert.equal(a.length, 32);
    assert.deepEqual(derivar("huella-correo"), a);
    assert.notDeepEqual(derivar("otra-cosa"), a);
    assert.notDeepEqual(a, clave);
    assert.notDeepEqual(crearCifrador(randomBytes(32)).derivar("huella-correo"), a);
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
    assert.equal(descifrar(cifrar("grand, thanks", aqui), aqui), "grand, thanks");
    assert.equal(descifrarCon(cifrar("grand, thanks", aqui), aqui), "grand, thanks");
    assert.deepEqual(derivarClave("huella-correo"), derivar("huella-correo"));
  });
});
