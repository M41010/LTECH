// @vitest-environment jsdom
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AnchorHTMLAttributes } from "react";
import { describe, expect, it, vi } from "vitest";
import { json, pintar, simularApi } from "@/pruebas/utilidades";
import { MarcoApp } from "./MarcoApp";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, push: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ href, ...resto }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...resto} />,
}));

const YO = { usuario: { id: "u1", correo: "lucia@ejemplo.test", nombre: "Lucía", creadoEn: "2026-12-01T10:00:00Z" } };

describe("MarcoApp: salir en todos los dispositivos", () => {
  it("pide confirmación, llama a /api/auth/salir-de-todo y lleva a Entrar", async () => {
    replace.mockClear();
    const fetchFalso = simularApi({
      "GET /api/auth/yo": json(YO),
      "POST /api/auth/salir-de-todo": () => new Response(null, { status: 204 }),
    });
    pintar(<MarcoApp>contenido</MarcoApp>);
    await userEvent.click(screen.getByRole("button", { name: "Salir en todos los dispositivos" }));
    expect(screen.getByRole("alertdialog", { name: "¿Salir en todos los dispositivos?" })).toBeTruthy();
    expect(fetchFalso.mock.calls.some(([url]) => String(url).endsWith("/salir-de-todo"))).toBe(false);

    await userEvent.click(screen.getByRole("button", { name: "Salir en todos" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/entrar"));
    expect(fetchFalso.mock.calls.some(([url, init]) => String(url) === "/api/auth/salir-de-todo" && init?.method === "POST")).toBe(true);
  });

  it("si falla, se queda en el diálogo con el mensaje de la API", async () => {
    replace.mockClear();
    simularApi({
      "GET /api/auth/yo": json(YO),
      "POST /api/auth/salir-de-todo": json({ error: { codigo: "error_interno", mensaje: "Algo ha fallado en el servidor." } }, 500),
    });
    pintar(<MarcoApp>contenido</MarcoApp>);
    await userEvent.click(screen.getByRole("button", { name: "Salir en todos los dispositivos" }));
    await userEvent.click(screen.getByRole("button", { name: "Salir en todos" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Algo ha fallado en el servidor.");
    expect(replace).not.toHaveBeenCalled();
  });
});
