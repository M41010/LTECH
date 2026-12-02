import { describe, expect, it } from "vitest";
import { ErrorApi } from "@/cliente/api";
import { debeReintentar } from "./Proveedores";

const error = (estado: number) => new ErrorApi({ estado, codigo: "x", mensaje: "x" });

describe("debeReintentar", () => {
  it("reintenta sin conexión y con errores del servidor, hasta dos veces", () => {
    expect(debeReintentar(0, error(0))).toBe(true);
    expect(debeReintentar(1, error(502))).toBe(true);
    expect(debeReintentar(2, error(503))).toBe(false);
  });

  it("no reintenta errores del cliente (4xx)", () => {
    for (const estado of [400, 401, 403, 404, 409, 429]) expect(debeReintentar(0, error(estado))).toBe(false);
  });
});
