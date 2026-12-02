import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { estadoInvitacion } from "../servicios/invitaciones.js";
import { leerOpciones } from "./opciones-invitacion.js";

describe("crear-invitacion: opciones de la consola", () => {
  it("por defecto, 7 días, para cualquiera y con el primer origen permitido", () => {
    assert.deepEqual(leerOpciones([], { ORIGENES_PERMITIDOS: "http://localhost:3300,http://127.0.0.1:3300" }), {
      correo: null,
      dias: 7,
      url: "http://localhost:3300",
    });
    assert.deepEqual(leerOpciones([], {}), { correo: null, dias: 7, url: "http://localhost:3300" });
  });

  it("correo normalizado, días y URL sin barra final", () => {
    assert.deepEqual(leerOpciones(["--correo", " Ana@Ejemplo.TEST ", "--dias", "30", "--url", "https://ltech.ejemplo/"], {}), {
      correo: "ana@ejemplo.test",
      dias: 30,
      url: "https://ltech.ejemplo",
    });
    assert.deepEqual(leerOpciones(["--ayuda"], {}), { ayuda: true });
  });

  it("rechaza lo que no vale con un mensaje claro", () => {
    assert.throws(() => leerOpciones(["--correo", "no-es-correo"], {}), /no es un correo válido/);
    for (const dias of ["0", "31", "1.5", "siete"]) assert.throws(() => leerOpciones(["--dias", dias], {}), /--dias/, dias);
    assert.throws(() => leerOpciones(["--url", "ftp://x"], {}), /no es un origen/);
    assert.throws(() => leerOpciones(["--otra"], {}));
  });
});

describe("estado de una invitación", () => {
  const ahora = new Date("2026-12-02T12:00:00Z");
  const base = { usada_en: null, revocada_en: null, caduca_en: new Date("2026-12-03T12:00:00Z") };

  it("pendiente hasta que caduca; usada y anulada ganan a caducada", () => {
    assert.equal(estadoInvitacion(base, ahora), "pendiente");
    assert.equal(estadoInvitacion({ ...base, caduca_en: ahora }, ahora), "caducada");
    assert.equal(estadoInvitacion({ ...base, caduca_en: new Date(0), usada_en: new Date(0) }, ahora), "usada");
    assert.equal(estadoInvitacion({ ...base, caduca_en: new Date(0), revocada_en: new Date(0) }, ahora), "revocada");
  });
});
