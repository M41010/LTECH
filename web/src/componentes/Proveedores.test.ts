import { describe, expect, it, vi } from "vitest";
import { ErrorApi } from "@/cliente/api";
import { crearCliente, debeReintentar, vigilarSesion } from "./Proveedores";

const error = (estado: number, codigo = "x") => new ErrorApi({ estado, codigo, mensaje: "x" });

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

describe("vigilarSesion", () => {
  it("avisa cuando una consulta o un cambio fallan por no tener sesión", async () => {
    const cliente = crearCliente();
    const alPerderSesion = vi.fn();
    const dejar = vigilarSesion(cliente, alPerderSesion);

    await cliente.fetchQuery({ queryKey: ["a"], queryFn: () => Promise.reject(error(401, "caducada")), retry: false }).catch(() => {});
    expect(alPerderSesion).toHaveBeenCalledTimes(1);
    expect(alPerderSesion.mock.calls[0][0]).toMatchObject({ codigo: "caducada" });

    const cambio = cliente.getMutationCache().build(cliente, { mutationFn: () => Promise.reject(error(401, "sin_sesion")) });
    await cambio.execute(undefined).catch(() => {});
    expect(alPerderSesion).toHaveBeenCalledTimes(2);
    dejar();
  });

  it("no avisa con credenciales incorrectas ni con otros errores", async () => {
    const cliente = crearCliente();
    const alPerderSesion = vi.fn();
    vigilarSesion(cliente, alPerderSesion);
    for (const [i, e] of [error(401, "credenciales_invalidas"), error(404), error(500)].entries()) {
      await cliente.fetchQuery({ queryKey: [i], queryFn: () => Promise.reject(e), retry: false }).catch(() => {});
    }
    expect(alPerderSesion).not.toHaveBeenCalled();
  });
});
