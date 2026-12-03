import { describe, expect, it, vi } from "vitest";
import {
  CODIGOS_CLIENTE,
  crearClienteApi,
  ErrorApi,
  esErrorDeSesion,
  MENSAJE_SIN_CONEXION,
  MENSAJE_SIN_RESPUESTA,
  type FetchApi,
  type PeticionHttp,
  type RespuestaHttp,
  rutaApi,
} from "./api";

function respuesta(estado: number, cuerpo?: unknown, cabeceras: Record<string, string> = {}): RespuestaHttp {
  const texto = cuerpo === undefined ? "" : typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo);
  const mapa = new Map(Object.entries(cabeceras).map(([k, v]) => [k.toLowerCase(), v]));
  return { ok: estado >= 200 && estado < 300, status: estado, headers: { get: (n) => mapa.get(n.toLowerCase()) ?? null }, text: async () => texto };
}

/** Un fetch falso que apunta lo que recibe y responde lo que se le diga. */
function fetchFalso(responder: (url: string, peticion: PeticionHttp) => RespuestaHttp | Promise<RespuestaHttp>) {
  const llamadas: { url: string; peticion: PeticionHttp }[] = [];
  const fetch: FetchApi = async (url, peticion) => {
    llamadas.push({ url, peticion });
    return responder(url, peticion);
  };
  return { fetch, llamadas };
}

const BASE = "http://192.168.1.20:3300";

describe("cliente de la API de la app", () => {
  it("manda el token como Bearer, sin cookies ni Origin, y el cuerpo como JSON", async () => {
    const { fetch, llamadas } = fetchFalso(() => respuesta(201, { ok: true }));
    const api = crearClienteApi({ base: BASE, token: "t".repeat(43), fetch });
    expect(await api.post("/sesiones", { perfilId: "p", tipo: "conversacion" })).toEqual({ ok: true });
    const { url, peticion } = llamadas[0]!;
    expect(url).toBe(`${BASE}/api/sesiones`);
    expect(peticion.method).toBe("POST");
    expect(peticion.headers.Authorization).toBe(`Bearer ${"t".repeat(43)}`);
    expect(peticion.headers["Content-Type"]).toBe("application/json");
    expect(Object.keys(peticion.headers).map((k) => k.toLowerCase())).not.toContain("cookie");
    expect(Object.keys(peticion.headers).map((k) => k.toLowerCase())).not.toContain("origin");
    expect(JSON.parse(String(peticion.body ?? ""))).toEqual({ perfilId: "p", tipo: "conversacion" });
  });

  it("sin token no manda Authorization (para entrar)", async () => {
    const { fetch, llamadas } = fetchFalso(() => respuesta(200, { token: "x" }));
    await crearClienteApi({ base: BASE, fetch }).post("/auth/entrar", { correo: "a", contrasena: "b", cliente: "movil" });
    expect(llamadas[0]?.peticion.headers.Authorization).toBeUndefined();
  });

  it("204 y cuerpo vacío devuelven undefined", async () => {
    const { fetch } = fetchFalso(() => respuesta(204));
    expect(await crearClienteApi({ base: BASE, token: "x", fetch }).post("/auth/salir")).toBeUndefined();
  });

  it("convierte el error de la API en ErrorApi con su código, mensaje, campos y Retry-After", async () => {
    const { fetch } = fetchFalso(() =>
      respuesta(429, { error: { codigo: "demasiados_intentos", mensaje: "Espera 15 minutos." } }, { "Retry-After": "900" }),
    );
    const error = await crearClienteApi({ base: BASE, fetch }).post("/auth/entrar", {}).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ErrorApi);
    expect(error).toMatchObject({ estado: 429, codigo: "demasiados_intentos", mensaje: "Espera 15 minutos.", reintentarEnSegundos: 900 });

    const { fetch: f2 } = fetchFalso(() => respuesta(400, { error: { codigo: "datos_invalidos", mensaje: "Revisa.", campos: { correo: "Falta." } } }));
    await expect(crearClienteApi({ base: BASE, fetch: f2 }).post("/x")).rejects.toMatchObject({ campos: { correo: "Falta." } });
  });

  it("una respuesta sin el formato de la API (un 502 de un proxy) lleva un mensaje por defecto", async () => {
    const { fetch } = fetchFalso(() => respuesta(502, "<html>Bad gateway</html>"));
    await expect(crearClienteApi({ base: BASE, fetch }).get("/perfiles")).rejects.toMatchObject({
      estado: 502,
      codigo: CODIGOS_CLIENTE.respuestaInvalida,
      mensaje: expect.stringContaining("no responde"),
    });
  });

  it("sin conexión: ErrorApi con estado 0", async () => {
    const fetch: FetchApi = async () => {
      throw new TypeError("Network request failed");
    };
    await expect(crearClienteApi({ base: BASE, fetch }).get("/perfiles")).rejects.toMatchObject({ estado: 0, codigo: "sin_conexion", mensaje: MENSAJE_SIN_CONEXION });
  });

  it("si pasa el plazo, sin_respuesta; si cancela quien llamó, se relanza la cancelación", async () => {
    vi.useFakeTimers();
    try {
      const colgado: FetchApi = (_url, { signal }) =>
        new Promise((_r, rechazar) => signal?.addEventListener("abort", () => rechazar(new DOMException("Abortada", "AbortError"))));
      const promesa = crearClienteApi({ base: BASE, fetch: colgado }).pedir("/perfiles", { plazoMs: 1000 }).catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(1001);
      expect(await promesa).toMatchObject({ codigo: "sin_respuesta", mensaje: MENSAJE_SIN_RESPUESTA });

      const control = new AbortController();
      const cancelada = crearClienteApi({ base: BASE, fetch: colgado }).get("/perfiles", control.signal).catch((e: unknown) => e);
      control.abort();
      expect(await cancelada).toMatchObject({ name: "AbortError" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("un 401 de sesión con token avisa para volver a entrar; credenciales_invalidas no", async () => {
    const alCaducar = vi.fn();
    const { fetch } = fetchFalso((url) =>
      url.endsWith("/auth/entrar")
        ? respuesta(401, { error: { codigo: "credenciales_invalidas", mensaje: "No." } })
        : respuesta(401, { error: { codigo: "inactividad", mensaje: "30 días sin usarla." } }),
    );
    const api = crearClienteApi({ base: BASE, token: "x", fetch, alCaducar });
    const error = await api.get("/perfiles").catch((e: unknown) => e);
    expect(esErrorDeSesion(error)).toBe(true);
    expect(alCaducar).toHaveBeenCalledTimes(1);
    expect(alCaducar.mock.calls[0]?.[0]).toMatchObject({ codigo: "inactividad" });

    const malas = await api.post("/auth/entrar").catch((e: unknown) => e);
    expect(esErrorDeSesion(malas)).toBe(false);
    expect(alCaducar).toHaveBeenCalledTimes(1);
  });

  it("un cuerpo 200 que no es JSON es respuesta_invalida", async () => {
    const { fetch } = fetchFalso(() => respuesta(200, "<html>otra web</html>"));
    await expect(crearClienteApi({ base: BASE, fetch }).get("/perfiles")).rejects.toMatchObject({ codigo: "respuesta_invalida" });
  });

  it("rutaApi añade /api una sola vez", () => {
    expect(rutaApi("/auth/yo")).toBe("/api/auth/yo");
    expect(rutaApi("perfiles")).toBe("/api/perfiles");
    expect(rutaApi("/api/salud")).toBe("/api/salud");
  });
});
