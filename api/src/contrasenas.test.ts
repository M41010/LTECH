import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  cargarListaContrasenas,
  MENSAJE_CONTRASENA_COMUN,
  MENSAJE_CONTRASENA_PERSONAL,
  normalizar,
  problemaContrasenaNueva,
} from "./contrasenas.js";

const cuenta = { correo: "lucia.martin@ejemplo.test", nombre: "Lucía Martín" };
const problema = (contrasena: string) => problemaContrasenaNueva(contrasena, cuenta);

describe("política de contraseñas nuevas", () => {
  it("la lista se carga una vez y ya viene normalizada", () => {
    const lista = cargarListaContrasenas();
    assert.ok(lista.size > 25_000, `solo ${lista.size} contraseñas`);
    assert.equal(cargarListaContrasenas(), lista);
    for (const contrasena of lista) assert.equal(normalizar(contrasena), contrasena);
  });

  it("rechaza las cortas y las larguísimas", () => {
    assert.match(problema("corta-11ch!") ?? "", /al menos 12 caracteres/);
    assert.match(problema("x9-".repeat(70)) ?? "", /no puede pasar de 200/);
  });

  it("rechaza las de la lista de filtradas, sin mirar mayúsculas", () => {
    for (const contrasena of ["qwerty123456", "1q2w3e4r5t6y", "QAZWSXEDC123", "MinecRaft123", "iloveyou1234"]) {
      assert.equal(problema(contrasena), MENSAJE_CONTRASENA_COMUN, contrasena);
    }
  });

  it("rechaza las palabras obvias de LTECH y de los idiomas con números, años o signos", () => {
    for (const contrasena of [
      "contraseña123", "Contrasena2024!", "CONTRASEÑA-2025", "c0ntr4s3ña2024", "p4ssw0rd2024!",
      "English12345", "ingles-2026!", "LTECH2026ltech", "Deutsch12345", "francais2025!", "tutoringles1",
      "123456aleman", "dublin-ireland-1",
    ]) {
      assert.equal(problema(contrasena), MENSAJE_CONTRASENA_COMUN, contrasena);
    }
  });

  it("rechaza un carácter repetido, trozos repetidos y secuencias", () => {
    for (const contrasena of [
      "aaaaaaaaaaaa", "ñññññññññññññ", "abababababab", "abcabcabcabc", "holaholahola",
      "abcdefghijklm", "zyxwvutsrqpo", "123456789012", "987654321098", "qwertyuiopas", "1qaz2wsx3edc4rfv",
    ]) {
      assert.equal(problema(contrasena), MENSAJE_CONTRASENA_COMUN, contrasena);
    }
  });

  it("rechaza las que llevan el correo o el nombre", () => {
    for (const contrasena of ["lucia.martin@ejemplo.test", "Lucia-de-viaje-7", "mi-clave-MARTIN", "zz-luciamartin-zz"]) {
      assert.equal(problema(contrasena), MENSAJE_CONTRASENA_PERSONAL, contrasena);
    }
  });

  it("acepta frases y contraseñas largas propias", () => {
    for (const contrasena of [
      "caballo-correcto-pila-grapa", "Mi gato habla 3 idiomas raros", "verde-tren-lluvia-sol",
      "otra-contrasena-larga", "Zq8#mV2!pL7&", "the craic was mighty in 1999",
    ]) {
      assert.equal(problema(contrasena), null, contrasena);
    }
  });
});
