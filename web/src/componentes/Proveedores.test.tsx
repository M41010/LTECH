// @vitest-environment jsdom
import { useQuery } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { api } from "@/cliente/api";
import { json, simularApi } from "@/pruebas/utilidades";
import { Proveedores } from "./Proveedores";

const router = { replace: vi.fn(), push: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

function Protegida() {
  const perfiles = useQuery({ queryKey: ["perfiles"], queryFn: () => api.get("/perfiles"), retry: false });
  return <p>{perfiles.isError ? "error" : "cargando"}</p>;
}

describe("Proveedores: redirección por 401", () => {
  it("una página protegida lleva a «Entrar» con la ruta para volver", async () => {
    window.history.pushState({}, "", "/sesion/abc?x=1");
    router.replace.mockClear();
    simularApi({ "GET /api/perfiles": json({ error: { codigo: "caducada", mensaje: "Tu sesión ha caducado." } }, 401) });
    render(
      <Proveedores>
        <Protegida />
      </Proveedores>,
    );
    await screen.findByText("error");
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/entrar?volver=%2Fsesion%2Fabc%3Fx%3D1"));
    expect(router.replace).toHaveBeenCalledTimes(1);
  });

  it("en «Entrar» un 401 no redirige", async () => {
    window.history.pushState({}, "", "/entrar");
    router.replace.mockClear();
    simularApi({ "GET /api/perfiles": json({ error: { codigo: "sin_sesion", mensaje: "Entra." } }, 401) });
    render(
      <Proveedores>
        <Protegida />
      </Proveedores>,
    );
    await screen.findByText("error");
    expect(router.replace).not.toHaveBeenCalled();
  });
});
