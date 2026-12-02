// @vitest-environment jsdom
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AnchorHTMLAttributes } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLAVE_LECTURA } from "@/cliente/voz";
import type { Mensaje, Perfil, Sesion } from "@/lib/tipos";
import { cuerpoDeLlamada, json, pintar, simularApi } from "@/pruebas/utilidades";
import { PantallaSesion } from "./PantallaSesion";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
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

const mensaje = (orden: number, rol: Mensaje["rol"], contenido: string, origen: Mensaje["origen"] = "texto"): Mensaje => ({
  id: `m${orden}`,
  orden,
  rol,
  contenido,
  creadoEn: "2026-12-02T18:00:00Z",
  origen,
});

function sse(eventos: [string, unknown][]) {
  const texto = eventos.map(([evento, datos]) => `event: ${evento}\ndata: ${JSON.stringify(datos)}\n\n`).join("");
  return () => new Response(new TextEncoder().encode(texto), { status: 200, headers: { "Content-Type": "text/event-stream; charset=utf-8" } });
}

const ogg = () => new Response(new Uint8Array([79, 103, 103, 83]), { headers: { "Content-Type": "audio/ogg", "X-Partes": "1" } });

const BASE = {
  "GET /api/perfiles/p1": json({ perfil: PERFIL, erroresFrecuentes: [], vocabularioPendiente: 0, ultimaSesion: null, sesionEnCurso: SESION }),
  "GET /api/idiomas": json({
    idiomas: [{ codigo: "en", nombre: "Inglés", nombreNativo: "English", modoPorDefecto: "perfeccionamiento", categoriasError: [] }],
  }),
  "GET /api/capacidades": json({ voz: true }),
  "GET /api/sesiones/s1": json({ sesion: SESION, mensajes: [mensaje(1, "tutor", "Hi! What would you like?")], analisis: null }),
};

/** `MediaRecorder` falso: al parar, entrega un trozo de audio. */
class GrabadorFalso {
  static isTypeSupported = (tipo: string) => tipo === "audio/webm;codecs=opus";
  state = "inactive";
  mimeType: string;
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(_flujo: unknown, opciones: { mimeType?: string }) {
    this.mimeType = opciones.mimeType ?? "";
  }
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob(["audio de prueba"], { type: this.mimeType }) });
    this.onstop?.();
  }
}

let ahora = 1_000_000;
const pista = { stop: vi.fn() };
const getUserMedia = vi.fn(async () => ({ getTracks: () => [pista] }));
const play = vi.fn(() => Promise.resolve());

beforeEach(() => {
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  vi.spyOn(Date, "now").mockImplementation(() => ahora);
  vi.stubGlobal("MediaRecorder", GrabadorFalso);
  Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia }, configurable: true });
  getUserMedia.mockClear();
  pista.stop.mockClear();
  play.mockClear();
  window.HTMLMediaElement.prototype.play = play;
  window.HTMLMediaElement.prototype.pause = vi.fn();
  URL.createObjectURL = vi.fn(() => "blob:audio");
  URL.revokeObjectURL = vi.fn();
  localStorage.clear();
});
afterEach(() => vi.restoreAllMocks());

describe("Chat con voz", () => {
  it("sin voz en la instalación, ni micrófono ni «Escuchar»", async () => {
    simularApi({ ...BASE, "GET /api/capacidades": json({ voz: false }) });
    pintar(<PantallaSesion sesionId="s1" />);
    await screen.findByText("Hi! What would you like?");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Dictar por voz" })).toBeNull());
    expect(screen.queryByRole("button", { name: "Escuchar" })).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("graba, transcribe, deja revisar con las dudosas marcadas y envía como mensaje por voz", async () => {
    const usuario = userEvent.setup();
    const fetchFalso = simularApi({
      ...BASE,
      "POST /api/sesiones/s1/transcripcion": json({
        texto: "I'd like a coffee please",
        confianzaMedia: 0.7,
        palabrasDudosas: [{ palabra: "coffee", confianza: 0.32 }],
      }),
      "POST /api/sesiones/s1/mensajes": sse([
        ["fin", { mensajeUsuario: mensaje(2, "usuario", "I'd like a coffee please, thanks", "voz"), mensajeTutor: mensaje(3, "tutor", "Sure!") }],
      ]),
    });
    pintar(<PantallaSesion sesionId="s1" />);

    const microfono = await screen.findByRole("button", { name: "Dictar por voz" });
    await usuario.click(microfono);
    const parar = await screen.findByRole("button", { name: /Parar y transcribir/ });
    expect(parar.getAttribute("aria-pressed")).toBe("true");
    expect(getUserMedia).toHaveBeenCalledOnce();
    ahora += 3_000;
    await usuario.click(parar);

    const caja = screen.getByLabelText("Tu mensaje");
    await waitFor(() => expect(caja).toHaveProperty("value", "I'd like a coffee please"));
    expect(pista.stop).toHaveBeenCalled();
    // El audio va tal cual, con su tipo.
    const llamada = fetchFalso.mock.calls.find(([url]) => url === "/api/sesiones/s1/transcripcion");
    expect((llamada?.[1]?.body as Blob).type).toBe("audio/webm;codecs=opus");
    // La palabra dudosa, marcada y explicada.
    expect(within(screen.getByTestId("marcas-dudosas")).getByText("coffee").tagName).toBe("MARK");
    expect(screen.getByText(/puede que no se hayan entendido bien \(coffee\)/)).toBeTruthy();

    await usuario.type(caja, ", thanks{Enter}");
    expect(await screen.findByText("Sure!")).toBeTruthy();
    expect(cuerpoDeLlamada(fetchFalso, fetchFalso.mock.calls.findIndex(([url]) => url === "/api/sesiones/s1/mensajes"))).toEqual({
      contenido: "I'd like a coffee please, thanks",
      origen: "voz",
      palabrasDudosas: [{ palabra: "coffee", confianza: 0.32 }],
    });
    expect(screen.getByText("Dictado por voz")).toBeTruthy();
    expect(screen.queryByTestId("marcas-dudosas")).toBeNull();
  });

  it("si se niega el permiso del micrófono, lo explica; con un error de la API, enseña su mensaje", async () => {
    const usuario = userEvent.setup();
    simularApi({
      ...BASE,
      "POST /api/sesiones/s1/transcripcion": json({ error: { codigo: "voz_ocupada", mensaje: "El servicio de voz está ocupado." } }, 503),
    });
    pintar(<PantallaSesion sesionId="s1" />);
    getUserMedia.mockRejectedValueOnce(new DOMException("denegado", "NotAllowedError"));
    await usuario.click(await screen.findByRole("button", { name: "Dictar por voz" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/No hay permiso para usar el micrófono/);
    await usuario.click(screen.getByRole("button", { name: "Cerrar el aviso" }));
    expect(screen.queryByRole("alert")).toBeNull();

    await usuario.click(screen.getByRole("button", { name: "Dictar por voz" }));
    ahora += 2_000;
    await usuario.click(await screen.findByRole("button", { name: /Parar y transcribir/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("El servicio de voz está ocupado.");
    expect(screen.getByLabelText("Tu mensaje")).toHaveProperty("value", "");
  });

  it("una grabación demasiado corta no se manda", async () => {
    const usuario = userEvent.setup();
    const fetchFalso = simularApi(BASE);
    pintar(<PantallaSesion sesionId="s1" />);
    await usuario.click(await screen.findByRole("button", { name: "Dictar por voz" }));
    ahora += 100;
    await usuario.click(await screen.findByRole("button", { name: /Parar y transcribir/ }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/demasiado corta/);
    expect(fetchFalso.mock.calls.some(([url]) => url === "/api/sesiones/s1/transcripcion")).toBe(false);
  });

  it("«Escuchar» pide el audio del mensaje y lo reproduce; con la lectura automática, cada respuesta nueva suena sola", async () => {
    const usuario = userEvent.setup();
    const fetchFalso = simularApi({
      ...BASE,
      "POST /api/sesiones/s1/mensajes/m1/audio?parte=0": ogg,
      "POST /api/sesiones/s1/mensajes/m3/audio?parte=0": ogg,
      "POST /api/sesiones/s1/mensajes": sse([["fin", { mensajeUsuario: mensaje(2, "usuario", "Tea"), mensajeTutor: mensaje(3, "tutor", "Good choice!") }]]),
    });
    pintar(<PantallaSesion sesionId="s1" />);

    await usuario.click(await screen.findByRole("button", { name: "Escuchar" }));
    await waitFor(() => expect(play).toHaveBeenCalledOnce());
    expect(fetchFalso.mock.calls.some(([url, init]) => url === "/api/sesiones/s1/mensajes/m1/audio?parte=0" && init?.method === "POST")).toBe(true);
    expect(screen.getByRole("button", { name: "Parar" })).toBeTruthy();

    const interruptor = screen.getByRole("switch", { name: "Leer respuestas en voz alta" });
    await usuario.click(interruptor);
    expect(localStorage.getItem(CLAVE_LECTURA)).toBe("1");
    await usuario.type(screen.getByLabelText("Tu mensaje"), "Tea{Enter}");
    expect(await screen.findByText("Good choice!")).toBeTruthy();
    await waitFor(() => expect(fetchFalso.mock.calls.some(([url]) => url === "/api/sesiones/s1/mensajes/m3/audio?parte=0")).toBe(true));
    await waitFor(() => expect(play).toHaveBeenCalledTimes(2));
  });
});
