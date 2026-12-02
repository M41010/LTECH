import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { mensajeErrorPuerto } from "./app.js";

describe("arranque: puerto", () => {
  it("explica por qué no se puede abrir el puerto, sin decir «escuchando»", async () => {
    const ocupado = createServer().listen(0);
    await new Promise((resolve) => ocupado.once("listening", resolve));
    const puerto = (ocupado.address() as AddressInfo).port;
    try {
      const error = await new Promise<unknown>((resolve) => createServer().once("error", resolve).listen(puerto));
      assert.match(mensajeErrorPuerto(error, puerto), new RegExp(`puerto ${puerto}: ya lo está usando otro proceso`));
    } finally {
      ocupado.close();
    }
    assert.match(mensajeErrorPuerto({ code: "EACCES" }, 4300), /Hyper-V/);
    assert.match(mensajeErrorPuerto(new Error("x"), 1), /error desconocido/);
  });
});
