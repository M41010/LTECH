// @vitest-environment jsdom
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AnchorHTMLAttributes } from "react";
import { describe, expect, it, vi } from "vitest";
import { cuerpoDeLlamada, json, pintar, simularApi } from "@/pruebas/utilidades";
import { PantallaAdmin } from "./PantallaAdmin";
import { PantallaCuenta } from "./PantallaCuenta";

const router = { replace: vi.fn(), push: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("next/link", () => ({
  default: ({ href, ...resto }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...resto} />,
}));

const ANA = { id: "u1", correo: "ana@ejemplo.com", nombre: "Ana", rol: "admin", creadoEn: "2026-11-02T10:00:00Z" };
const indiceDe = (fetchFalso: ReturnType<typeof simularApi>, metodo: string, ruta: string) =>
  fetchFalso.mock.calls.findIndex(([url, init]) => String(url) === ruta && (init?.method ?? "GET") === metodo);

describe("Tu cuenta (ADR 0016)", () => {
  it("cambiar la contraseña: el error de la actual va en su campo; al acertar, dice cuántas sesiones se cerraron", async () => {
    const usuario = userEvent.setup();
    let intento = 0;
    const fetchFalso = simularApi({
      "GET /api/auth/yo": json({ usuario: ANA }),
      "PUT /api/cuenta/contrasena": () =>
        ++intento === 1
          ? json({ error: { codigo: "contrasena_incorrecta", mensaje: "La contraseña actual no es correcta.", campos: { actual: "No es tu contraseña actual." } } }, 403)
          : json({ sesionesCerradas: 2 }),
    });
    pintar(<PantallaCuenta />);
    await usuario.type(await screen.findByLabelText("Contraseña actual"), "la de antes mal");
    await usuario.type(screen.getByLabelText("Contraseña nueva"), "otra frase nueva y larga");
    await usuario.click(screen.getByRole("button", { name: "Cambiar la contraseña" }));
    expect(await screen.findByText("No es tu contraseña actual.")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText("Contraseña actual"));
    expect(cuerpoDeLlamada(fetchFalso, indiceDe(fetchFalso, "PUT", "/api/cuenta/contrasena"))).toEqual({
      actual: "la de antes mal",
      nueva: "otra frase nueva y larga",
    });

    await usuario.click(screen.getByRole("button", { name: "Cambiar la contraseña" }));
    expect(await screen.findByText(/Se han cerrado 2 sesiones en otros dispositivos/)).toBeTruthy();
  });

  it("no envía una contraseña nueva corta o con el nombre", async () => {
    const usuario = userEvent.setup();
    const fetchFalso = simularApi({ "GET /api/auth/yo": json({ usuario: ANA }) });
    pintar(<PantallaCuenta />);
    await usuario.type(await screen.findByLabelText("Contraseña actual"), "lo que sea");
    await usuario.type(screen.getByLabelText("Contraseña nueva"), "corta");
    await usuario.click(screen.getByRole("button", { name: "Cambiar la contraseña" }));
    expect(await screen.findByText("La contraseña debe tener al menos 12 caracteres.")).toBeTruthy();
    expect(indiceDe(fetchFalso, "PUT", "/api/cuenta/contrasena")).toBe(-1);
  });

  it("exportar es un enlace de descarga a la API", async () => {
    simularApi({ "GET /api/auth/yo": json({ usuario: ANA }) });
    pintar(<PantallaCuenta />);
    const enlace = await screen.findByRole("link", { name: "Descargar mis datos" });
    expect(enlace.getAttribute("href")).toBe("/api/cuenta/exportacion");
    expect(enlace.hasAttribute("download")).toBe(true);
  });

  it("borrar la cuenta pide la contraseña; si es la última admin, enseña el motivo; si sale bien, a «Entrar»", async () => {
    const usuario = userEvent.setup();
    let intento = 0;
    const fetchFalso = simularApi({
      "GET /api/auth/yo": json({ usuario: ANA }),
      "DELETE /api/cuenta": () =>
        ++intento === 1
          ? json({ error: { codigo: "ultimo_admin", mensaje: "Eres la única persona que administra LTECH y hay 2 cuentas más." } }, 409)
          : new Response(null, { status: 204 }),
    });
    pintar(<PantallaCuenta />);
    await usuario.click(await screen.findByRole("button", { name: "Borrar mi cuenta" }));
    const dialogo = screen.getByRole("alertdialog", { name: "¿Borrar tu cuenta para siempre?" });
    await usuario.click(within(dialogo).getByRole("button", { name: "Borrar para siempre" }));
    expect(await within(dialogo).findByText("Escribe tu contraseña para confirmar.")).toBeTruthy();
    expect(indiceDe(fetchFalso, "DELETE", "/api/cuenta")).toBe(-1);

    await usuario.type(within(dialogo).getByLabelText("Tu contraseña"), "mi contraseña");
    await usuario.click(within(dialogo).getByRole("button", { name: "Borrar para siempre" }));
    expect(await within(dialogo).findByText(/única persona que administra/)).toBeTruthy();
    expect(cuerpoDeLlamada(fetchFalso, indiceDe(fetchFalso, "DELETE", "/api/cuenta"))).toEqual({ contrasena: "mi contraseña" });

    await usuario.click(within(dialogo).getByRole("button", { name: "Borrar para siempre" }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/entrar"));
  });
});

describe("Administración (ADR 0016)", () => {
  const INVITACION = {
    id: "i1",
    correo: null,
    estado: "pendiente",
    creadaEn: "2026-12-02T10:00:00Z",
    caducaEn: "2026-12-09T10:00:00Z",
    usadaEn: null,
    usadaPor: null,
  };
  const CUENTAS = [
    { ...ANA, ultimoUso: "2026-12-02T09:00:00Z" },
    { id: "u2", correo: "bruno@ejemplo.com", nombre: "Bruno", rol: "alumno", creadoEn: "2026-12-01T10:00:00Z", ultimoUso: null },
  ];

  it("crea una invitación y enseña el enlace para copiar, una sola vez", async () => {
    const usuario = userEvent.setup();
    const fetchFalso = simularApi({
      "GET /api/admin/invitaciones": json({ invitaciones: [] }),
      "GET /api/admin/usuarios": json({ usuarios: CUENTAS }),
      "POST /api/admin/invitaciones": json({ invitacion: { ...INVITACION, correo: "carla@ejemplo.com" }, token: "T".repeat(43) }, 201),
    });
    pintar(<PantallaAdmin />);
    expect(await screen.findByText("Aún no hay invitaciones")).toBeTruthy();
    await usuario.type(screen.getByLabelText("Correo (opcional)"), "carla@ejemplo.com");
    await usuario.selectOptions(screen.getByLabelText("Vale durante"), "14");
    await usuario.click(screen.getByRole("button", { name: "Crear invitación" }));

    const enlace = (await screen.findByLabelText(/Enlace para registrarse/)) as HTMLInputElement;
    expect(enlace.value).toBe(`${window.location.origin}/registro?invitacion=${"T".repeat(43)}`);
    expect(screen.getByText(/no se vuelve a enseñar/)).toBeTruthy();
    expect(cuerpoDeLlamada(fetchFalso, indiceDe(fetchFalso, "POST", "/api/admin/invitaciones"))).toEqual({ correo: "carla@ejemplo.com", dias: 14 });
  });

  it("lista invitaciones y cuentas (alta y último uso), y anula con confirmación", async () => {
    const usuario = userEvent.setup();
    const fetchFalso = simularApi({
      "GET /api/admin/invitaciones": json({ invitaciones: [INVITACION, { ...INVITACION, id: "i2", estado: "usada", usadaEn: "2026-12-02T11:00:00Z", usadaPor: { id: "u2", nombre: "Bruno" } }] }),
      "GET /api/admin/usuarios": json({ usuarios: CUENTAS }),
      "DELETE /api/admin/invitaciones/i1": new Response(null, { status: 204 }),
    });
    pintar(<PantallaAdmin />);
    const tabla = await screen.findByRole("table", { name: "Cuentas de LTECH" });
    expect(within(tabla).getByText("bruno@ejemplo.com")).toBeTruthy();
    expect(within(tabla).getByText("Nunca")).toBeTruthy();
    // En el móvil, la tabla se desplaza dentro de su caja (no la página), y la caja se enfoca para hacerlo con el teclado.
    const caja = tabla.closest('[role="region"]');
    expect(caja?.getAttribute("tabindex")).toBe("0");
    expect(caja?.className).toContain("overflow-x-auto");
    expect(screen.getByText(/usada .* por Bruno/)).toBeTruthy();
    // Solo la pendiente se puede anular.
    const anular = screen.getAllByRole("button", { name: "Anular" });
    expect(anular).toHaveLength(1);
    await usuario.click(anular[0] as HTMLElement);
    const dialogo = screen.getByRole("alertdialog", { name: "¿Anular esta invitación?" });
    await usuario.click(within(dialogo).getByRole("button", { name: "Anular" }));
    await waitFor(() => expect(indiceDe(fetchFalso, "DELETE", "/api/admin/invitaciones/i1")).toBeGreaterThan(-1));
  });

  it("si la cuenta no es admin, enseña el mensaje de la API", async () => {
    const prohibido = () => json({ error: { codigo: "solo_admin", mensaje: "Esta parte de LTECH es solo para quien la administra." } }, 403);
    simularApi({ "GET /api/admin/invitaciones": prohibido, "GET /api/admin/usuarios": prohibido });
    pintar(<PantallaAdmin />);
    expect((await screen.findAllByText(/solo para quien la administra/)).length).toBeGreaterThan(0);
  });
});
