// @vitest-environment jsdom
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AnchorHTMLAttributes } from "react";
import { describe, expect, it, vi } from "vitest";
import { cuerpoDeLlamada, json, pintar, simularApi } from "@/pruebas/utilidades";
import { PantallaRegistro } from "./PantallaRegistro";

const router = { replace: vi.fn(), push: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("next/link", () => ({
  default: ({ href, ...resto }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...resto} />,
}));

const TOKEN = "a".repeat(43);
const CERRADO = json({ abierto: false, primeraCuenta: false, pideToken: false });
const USUARIO = { id: "u2", correo: "bruno@ejemplo.com", nombre: "Bruno", rol: "alumno", creadoEn: "2026-12-02T10:00:00Z" };

describe("Crear cuenta con invitación (ADR 0016)", () => {
  it("con el registro cerrado y sin invitación, explica que hace falta una", async () => {
    simularApi({ "GET /api/auth/estado-registro": CERRADO });
    pintar(<PantallaRegistro />);
    expect(await screen.findByRole("heading", { name: "El registro está cerrado" })).toBeTruthy();
    expect(screen.getByText(/hace falta una invitación/)).toBeTruthy();
  });

  it("comprueba la invitación, pone su correo (sin poder cambiarlo) y la manda al registrarse", async () => {
    const usuario = userEvent.setup();
    const fetchFalso = simularApi({
      "GET /api/auth/estado-registro": CERRADO,
      "POST /api/auth/invitacion": json({ invitacion: { correo: "bruno@ejemplo.com", caducaEn: "2026-12-09T10:00:00Z" } }),
      "POST /api/auth/registro": json({ usuario: USUARIO }, 201),
    });
    pintar(<PantallaRegistro invitacion={TOKEN} />);

    expect(await screen.findByText(/Te han invitado a LTECH con el correo bruno@ejemplo.com/)).toBeTruthy();
    const correo = screen.getByLabelText("Correo") as HTMLInputElement;
    expect(correo.value).toBe("bruno@ejemplo.com");
    expect(correo.readOnly).toBe(true);
    // El token no va en ninguna URL de la API.
    expect(fetchFalso.mock.calls.every(([url]) => !String(url).includes(TOKEN))).toBe(true);

    await usuario.type(screen.getByLabelText("Nombre"), "Bruno");
    await usuario.type(screen.getByLabelText("Contraseña"), "una frase bastante larga");
    await usuario.click(screen.getByRole("button", { name: "Crear cuenta" }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/perfiles/nuevo"));
    const llamada = fetchFalso.mock.calls.findIndex(([url, init]) => String(url) === "/api/auth/registro" && init?.method === "POST");
    expect(cuerpoDeLlamada(fetchFalso, llamada)).toEqual({
      nombre: "Bruno",
      correo: "bruno@ejemplo.com",
      contrasena: "una frase bastante larga",
      invitacion: TOKEN,
    });
  });

  it("si la invitación no vale, lo dice con el mensaje de la API y no enseña el formulario", async () => {
    simularApi({
      "GET /api/auth/estado-registro": CERRADO,
      "POST /api/auth/invitacion": json({ error: { codigo: "invitacion_no_valida", mensaje: "Esta invitación ha caducado. Pide una nueva a quien te invitó." } }, 403),
    });
    pintar(<PantallaRegistro invitacion={TOKEN} />);
    expect(await screen.findByRole("heading", { name: "Esta invitación no vale" })).toBeTruthy();
    expect(screen.getByText(/ha caducado/)).toBeTruthy();
    expect(screen.queryByLabelText("Contraseña")).toBeNull();
  });

  it("la primera cuenta con TOKEN_PRIMERA_CUENTA pide el código y lo manda", async () => {
    const usuario = userEvent.setup();
    const fetchFalso = simularApi({
      "GET /api/auth/estado-registro": json({ abierto: false, primeraCuenta: true, pideToken: true }),
      "POST /api/auth/registro": json(
        { error: { codigo: "token_primera_cuenta", mensaje: "La primera cuenta necesita el código.", campos: { tokenPrimeraCuenta: "El código no es correcto." } } },
        403,
      ),
    });
    pintar(<PantallaRegistro />);
    const codigo = await screen.findByLabelText("Código de la primera cuenta");
    await usuario.type(screen.getByLabelText("Nombre"), "Ana");
    await usuario.type(screen.getByLabelText("Correo"), "ana@ejemplo.com");
    await usuario.type(screen.getByLabelText("Contraseña"), "una frase bastante larga");
    await usuario.click(screen.getByRole("button", { name: "Crear cuenta" }));
    expect(await screen.findByText("Escribe el código de la primera cuenta.")).toBeTruthy();

    await usuario.type(codigo, "codigo-equivocado-123456");
    await usuario.click(screen.getByRole("button", { name: "Crear cuenta" }));
    expect(await screen.findByText("El código no es correcto.")).toBeTruthy();
    expect(cuerpoDeLlamada(fetchFalso, 1)).toMatchObject({ tokenPrimeraCuenta: "codigo-equivocado-123456" });
  });
});
