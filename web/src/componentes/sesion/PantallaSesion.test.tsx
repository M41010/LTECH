// @vitest-environment jsdom
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AnchorHTMLAttributes } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Mensaje, Perfil, Sesion } from "@/lib/tipos";
import { cuerpoDeLlamada, json, pintar, simularApi } from "@/pruebas/utilidades";
import { PantallaSesion } from "./PantallaSesion";

const router = { replace: vi.fn(), push: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("next/link", () => ({
  default: ({ href, ...resto }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...resto} />,
}));

const SESION: Sesion = {
  id: "s1",
  perfilId: "p1",
  tipo: "conversacion",
  estado: "en_curso",
  iniciadaEn: "2026-12-02T18:00:00Z",
  finalizadaEn: null,
  duracionSegundos: null,
  resumen: null,
  tareaManana: null,
};

const PERFIL: Perfil = {
  id: "p1",
  idioma: "en",
  modo: "perfeccionamiento",
  niveles: { comprension_oral: null, expresion_oral: null, lectura: "B2", escritura: "B2", gramatica: "B1", vocabulario: "B2" },
  nivelGlobal: "B2",
  fechaUltimaEvaluacion: "2026-11-30T10:00:00Z",
  evaluacionPendiente: false,
  reevaluacionPendiente: false,
  proximaReevaluacion: null,
  unidadActual: null,
  sesionRecomendada: { tipo: "conversacion", unidad: null },
  creadoEn: "2026-11-30T10:00:00Z",
};

const mensaje = (orden: number, rol: Mensaje["rol"], contenido: string): Mensaje => ({
  id: `m${orden}`,
  orden,
  rol,
  contenido,
  creadoEn: "2026-12-02T18:00:00Z",
});

/** Respuesta SSE con los eventos dados (`[nombre, datos]`). */
function sse(eventos: [string, unknown][]) {
  const texto = eventos.map(([evento, datos]) => `event: ${evento}\ndata: ${JSON.stringify(datos)}\n\n`).join("");
  return () =>
    new Response(new TextEncoder().encode(texto), {
      status: 200,
      headers: { "Content-Type": "text/event-stream; charset=utf-8" },
    });
}

const BASE = {
  "GET /api/perfiles/p1": json({ perfil: PERFIL, erroresFrecuentes: [], vocabularioPendiente: 0, ultimaSesion: null, sesionEnCurso: SESION }),
  "GET /api/idiomas": json({
    idiomas: [{ codigo: "en", nombre: "Inglés", nombreNativo: "English", modoPorDefecto: "perfeccionamiento", categoriasError: [] }],
  }),
};

beforeEach(() => {
  router.push.mockClear();
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
});

describe("Chat de la sesión", () => {
  it("Enter envía, el tutor responde en streaming y Mayús+Enter hace salto de línea", async () => {
    const usuario = userEvent.setup();
    const fetchFalso = simularApi({
      ...BASE,
      "GET /api/sesiones/s1": json({ sesion: SESION, mensajes: [mensaje(1, "tutor", "Hi! How was your **day**?")], analisis: null }),
      "POST /api/sesiones/s1/mensajes": sse([
        ["delta", { texto: "Sounds " }],
        ["delta", { texto: "great!" }],
        ["fin", { mensajeUsuario: mensaje(2, "usuario", "Busy\nbut fine"), mensajeTutor: mensaje(3, "tutor", "Sounds great!") }],
      ]),
    });
    pintar(<PantallaSesion sesionId="s1" />);

    // El énfasis del tutor, sin HTML.
    expect((await screen.findByText("day")).tagName).toBe("STRONG");

    const caja = screen.getByLabelText("Tu mensaje");
    await usuario.type(caja, "Busy{Shift>}{Enter}{/Shift}but fine");
    expect(caja).toHaveProperty("value", "Busy\nbut fine");
    await usuario.type(caja, "{Enter}");

    const conversacion = screen.getByRole("list", { name: "Conversación" });
    expect(await within(conversacion).findByText("Sounds great!")).toBeTruthy();
    expect(within(conversacion).getByText(/Busy/).textContent).toBe("Busy\nbut fine");
    expect(caja).toHaveProperty("value", "");
    // El lector de pantalla oye el turno entero al terminar (una región viva), no cada trozo del streaming: la lista
    // de la conversación no es viva.
    await waitFor(() => expect(screen.getAllByRole("status").map((s) => s.textContent)).toContain("El tutor dice: Sounds great!"));
    expect(conversacion.getAttribute("aria-live")).toBeNull();
    expect(cuerpoDeLlamada(fetchFalso, fetchFalso.mock.calls.findIndex(([url]) => url === "/api/sesiones/s1/mensajes"))).toEqual({
      contenido: "Busy\nbut fine",
    });
  });

  it("si el tutor falla, enseña el mensaje del error y deja reenviar", async () => {
    const usuario = userEvent.setup();
    let intentos = 0;
    const fetchFalso = simularApi({
      ...BASE,
      "GET /api/sesiones/s1": json({ sesion: SESION, mensajes: [mensaje(1, "tutor", "Hello!")], analisis: null }),
      "POST /api/sesiones/s1/mensajes": () => {
        intentos += 1;
        return intentos === 1
          ? sse([
              ["delta", { texto: "Wa" }],
              ["error", { codigo: "ia_no_disponible", mensaje: "El tutor no está disponible ahora. Reenvía tu mensaje en un momento." }],
            ])()
          : sse([["fin", { mensajeUsuario: mensaje(2, "usuario", "Hi"), mensajeTutor: mensaje(3, "tutor", "Welcome back!") }]])();
      },
    });
    pintar(<PantallaSesion sesionId="s1" />);

    await usuario.type(await screen.findByLabelText("Tu mensaje"), "Hi{Enter}");
    expect((await screen.findByRole("alert")).textContent).toContain("El tutor no está disponible ahora");
    // Lo que el tutor llevaba escrito no se queda.
    expect(screen.queryByText("Wa")).toBeNull();
    // El mensaje se guardó: no se ofrece editarlo, solo reenviarlo.
    expect(screen.queryByRole("button", { name: "Editar" })).toBeNull();

    await usuario.click(screen.getByRole("button", { name: "Reenviar" }));
    expect(await screen.findByText("Welcome back!")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    const envios = fetchFalso.mock.calls.filter(([url]) => url === "/api/sesiones/s1/mensajes");
    expect(envios).toHaveLength(2);
  });

  it("enseña el contador cerca del límite y no deja enviar por encima", async () => {
    const usuario = userEvent.setup();
    simularApi({
      ...BASE,
      "GET /api/sesiones/s1": json({ sesion: SESION, mensajes: [mensaje(1, "tutor", "Hello!")], analisis: null }),
    });
    pintar(<PantallaSesion sesionId="s1" />);
    const caja = await screen.findByLabelText("Tu mensaje");
    await usuario.click(caja);
    await usuario.paste("a".repeat(4001));
    expect(screen.getByText(/Sobran 1 caracteres/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Enviar" })).toHaveProperty("disabled", true);
  });

  it("«Terminar sesión» pide confirmación propia, espera al análisis y lleva al resumen", async () => {
    const usuario = userEvent.setup();
    let resolver: (r: Response) => void = () => {};
    simularApi({
      ...BASE,
      "GET /api/sesiones/s1": json({ sesion: SESION, mensajes: [mensaje(1, "tutor", "Hello!"), mensaje(2, "usuario", "Hi")], analisis: null }),
      "POST /api/sesiones/s1/finalizar": () => new Promise<Response>((r) => (resolver = r)),
    });
    pintar(<PantallaSesion sesionId="s1" />);

    await usuario.click(await screen.findByRole("button", { name: "Terminar sesión" }));
    const dialogo = await screen.findByRole("alertdialog", { name: "¿Terminar la sesión?" });
    await usuario.click(within(dialogo).getByRole("button", { name: "Terminar y analizar" }));

    expect(await screen.findByRole("dialog", { name: "Analizando tu sesión" })).toBeTruthy();
    expect(screen.getByRole("progressbar")).toBeTruthy();

    resolver(
      json({
        sesion: { ...SESION, estado: "analizada", finalizadaEn: "2026-12-02T18:20:00Z" },
        analisis: { resumen: "", tareaManana: "", puntosFuertes: [], errores: [], expresionesNuevas: [], erroresSuperados: [] },
      }),
    );
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/sesion/s1/resumen"));
  });

  it("una sesión terminada es de solo lectura, con enlace al resumen", async () => {
    simularApi({
      ...BASE,
      "GET /api/sesiones/s1": json({
        sesion: { ...SESION, estado: "analizada", finalizadaEn: "2026-12-02T18:20:00Z" },
        mensajes: [mensaje(1, "tutor", "Hello!")],
        analisis: null,
      }),
    });
    pintar(<PantallaSesion sesionId="s1" />);
    expect(await screen.findByRole("link", { name: "Ver el resumen" })).toHaveProperty("href", expect.stringContaining("/sesion/s1/resumen"));
    expect(screen.queryByLabelText("Tu mensaje")).toBeNull();
    expect(screen.queryByRole("button", { name: "Terminar sesión" })).toBeNull();
  });
});
