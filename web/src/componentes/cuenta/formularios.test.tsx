// @vitest-environment jsdom
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AnchorHTMLAttributes } from "react";
import { describe, expect, it, vi } from "vitest";
import { cuerpoDeLlamada, json, pintar, simularApi } from "@/pruebas/utilidades";
import { PantallaEntrar } from "./PantallaEntrar";
import { PantallaRegistro } from "./PantallaRegistro";

const router = { replace: vi.fn(), push: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("next/link", () => ({
  default: ({ href, ...resto }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...resto} />,
}));

const USUARIO = { id: "u1", correo: "ana@ejemplo.com", nombre: "Ana", creadoEn: "2026-12-02T10:00:00Z" };
const SIN_SESION = json({ error: { codigo: "sin_sesion", mensaje: "Entra para continuar." } }, 401);

describe("Crear cuenta", () => {
  it("explica la política de contraseña antes de escribir nada", async () => {
    simularApi({ "GET /api/auth/estado-registro": json({ abierto: true }) });
    pintar(<PantallaRegistro />);
    const campo = await screen.findByLabelText("Contraseña");
    const ayuda = document.getElementById(campo.getAttribute("aria-describedby") ?? "");
    expect(ayuda?.textContent).toMatch(/Al menos 12 caracteres/);
    expect(ayuda?.textContent).toMatch(/Sin tu nombre ni tu correo/);
    expect(ayuda?.textContent).toMatch(/filtrada/);
  });

  it("enseña cada error de datos_invalidos junto a su campo y enfoca el primero", async () => {
    const usuario = userEvent.setup();
    const fetchFalso = simularApi({
      "GET /api/auth/estado-registro": json({ abierto: true }),
      "POST /api/auth/registro": json(
        {
          error: {
            codigo: "datos_invalidos",
            mensaje: "Hay datos que no son válidos. Revisa los campos marcados.",
            campos: {
              correo: "Escribe un correo válido, como nombre@ejemplo.com.",
              contrasena: "Esa contraseña es demasiado común o ha aparecido en filtraciones. Elige otra.",
            },
          },
        },
        400,
      ),
    });
    pintar(<PantallaRegistro />);

    await usuario.type(await screen.findByLabelText("Nombre"), "Ana");
    await usuario.type(screen.getByLabelText("Correo"), "ana@ejemplo.com");
    await usuario.type(screen.getByLabelText("Contraseña"), "una frase bastante larga");
    await usuario.click(screen.getByRole("button", { name: "Crear cuenta" }));

    const correo = screen.getByLabelText("Correo");
    await waitFor(() => expect(correo).toHaveProperty("ariaInvalid", "true"));
    const errorCorreo = document.getElementById(correo.getAttribute("aria-describedby")?.split(" ")[0] ?? "");
    expect(errorCorreo?.textContent).toBe("Escribe un correo válido, como nombre@ejemplo.com.");
    expect(screen.getByLabelText("Contraseña").getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText(/demasiado común/)).toBeTruthy();
    expect(document.activeElement).toBe(correo);
    expect(cuerpoDeLlamada(fetchFalso, 1)).toEqual({
      nombre: "Ana",
      correo: "ana@ejemplo.com",
      contrasena: "una frase bastante larga",
    });
  });

  it("no envía una contraseña corta ni con el nombre: lo dice en el campo", async () => {
    const usuario = userEvent.setup();
    const fetchFalso = simularApi({ "GET /api/auth/estado-registro": json({ abierto: true }) });
    pintar(<PantallaRegistro />);

    await usuario.type(await screen.findByLabelText("Nombre"), "Ana");
    await usuario.type(screen.getByLabelText("Correo"), "anagarcia@ejemplo.com");
    await usuario.type(screen.getByLabelText("Contraseña"), "corta");
    await usuario.click(screen.getByRole("button", { name: "Crear cuenta" }));
    expect(await screen.findByText("La contraseña debe tener al menos 12 caracteres.")).toBeTruthy();

    await usuario.clear(screen.getByLabelText("Contraseña"));
    await usuario.type(screen.getByLabelText("Contraseña"), "soy anagarcia y ya");
    await usuario.click(screen.getByRole("button", { name: "Crear cuenta" }));
    expect(await screen.findByText("La contraseña no puede contener tu nombre ni tu correo.")).toBeTruthy();
    // Solo se pidió el estado del registro: el formulario no llegó a enviarse.
    expect(fetchFalso).toHaveBeenCalledTimes(1);
  });

  it("con el registro cerrado no hay formulario", async () => {
    simularApi({ "GET /api/auth/estado-registro": json({ abierto: false }) });
    pintar(<PantallaRegistro />);
    expect(await screen.findByRole("heading", { name: "El registro está cerrado" })).toBeTruthy();
    expect(screen.queryByLabelText("Contraseña")).toBeNull();
  });
});

describe("Entrar", () => {
  it("solo ofrece crear cuenta si el registro está abierto", async () => {
    simularApi({ "GET /api/auth/estado-registro": json({ abierto: false }), "GET /api/auth/yo": SIN_SESION });
    pintar(<PantallaEntrar volver={null} />);
    await screen.findByRole("heading", { name: "Entrar" });
    await waitFor(() => expect(screen.queryByRole("link", { name: "Crear cuenta" })).toBeNull());

    simularApi({ "GET /api/auth/estado-registro": json({ abierto: true }), "GET /api/auth/yo": SIN_SESION });
    pintar(<PantallaEntrar volver={null} />);
    expect(await screen.findByRole("link", { name: "Crear cuenta" })).toBeTruthy();
  });

  it("con credenciales incorrectas enseña el mensaje de la API", async () => {
    const usuario = userEvent.setup();
    simularApi({
      "GET /api/auth/estado-registro": json({ abierto: false }),
      "GET /api/auth/yo": SIN_SESION,
      "POST /api/auth/entrar": json(
        { error: { codigo: "credenciales_invalidas", mensaje: "El correo o la contraseña no son correctos." } },
        401,
      ),
    });
    pintar(<PantallaEntrar volver={null} />);
    await usuario.type(screen.getByLabelText("Correo"), "ana@ejemplo.com");
    await usuario.type(screen.getByLabelText("Contraseña"), "lo que sea");
    await usuario.click(screen.getByRole("button", { name: "Entrar" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/no son correctos/);
  });

  it("con 429 enseña cuánto hay que esperar y bloquea el botón", async () => {
    const usuario = userEvent.setup();
    simularApi({
      "GET /api/auth/estado-registro": json({ abierto: false }),
      "GET /api/auth/yo": SIN_SESION,
      "POST /api/auth/entrar": json(
        { error: { codigo: "demasiados_intentos", mensaje: "Demasiados intentos fallidos. Espera 2 minutos." } },
        429,
        { "Retry-After": "90" },
      ),
    });
    pintar(<PantallaEntrar volver={null} />);
    await usuario.type(screen.getByLabelText("Correo"), "ana@ejemplo.com");
    await usuario.type(screen.getByLabelText("Contraseña"), "lo que sea");
    await usuario.click(screen.getByRole("button", { name: "Entrar" }));
    const aviso = await screen.findByRole("alert");
    expect(aviso.textContent).toMatch(/Demasiados intentos/);
    expect(aviso.textContent).toMatch(/1:30/);
    expect(screen.getByRole("button", { name: /Espera 1:30/ })).toHaveProperty("disabled", true);
  });

  it("al entrar vuelve a la página de la que venía", async () => {
    const usuario = userEvent.setup();
    router.replace.mockClear();
    simularApi({
      "GET /api/auth/estado-registro": json({ abierto: false }),
      "GET /api/auth/yo": SIN_SESION,
      "POST /api/auth/entrar": json({ usuario: USUARIO }),
    });
    pintar(<PantallaEntrar volver="/sesion/s1" />);
    await usuario.type(screen.getByLabelText("Correo"), "ana@ejemplo.com");
    await usuario.type(screen.getByLabelText("Contraseña"), "una frase bastante larga");
    await usuario.click(screen.getByRole("button", { name: "Entrar" }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/sesion/s1"));
  });

  it("no vuelve a otro sitio aunque se lo pidan en la URL", async () => {
    const usuario = userEvent.setup();
    router.replace.mockClear();
    simularApi({
      "GET /api/auth/estado-registro": json({ abierto: false }),
      "GET /api/auth/yo": SIN_SESION,
      "POST /api/auth/entrar": json({ usuario: USUARIO }),
    });
    pintar(<PantallaEntrar volver="//malo.example/robar" />);
    await usuario.type(screen.getByLabelText("Correo"), "ana@ejemplo.com");
    await usuario.type(screen.getByLabelText("Contraseña"), "una frase bastante larga");
    await usuario.click(screen.getByRole("button", { name: "Entrar" }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
  });
});
