import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ErrorApi, esErrorDeSesion, MENSAJE_SIN_CONEXION, mensajePorDefecto, peticion, rutaApi } from "./api";

function simularFetch(respuesta: Response | (() => Promise<Response>)) {
  const fetchFalso = vi.fn(async () => (typeof respuesta === "function" ? respuesta() : respuesta));
  vi.stubGlobal("fetch", fetchFalso);
  return fetchFalso;
}

const json = (cuerpo: unknown, estado = 200, cabeceras: Record<string, string> = {}) =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers: { "Content-Type": "application/json", ...cabeceras } });

async function capturar(promesa: Promise<unknown>): Promise<ErrorApi> {
  try {
    await promesa;
  } catch (error) {
    expect(error).toBeInstanceOf(ErrorApi);
    return error as ErrorApi;
  }
  throw new Error("Se esperaba un ErrorApi");
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("rutaApi", () => {
  it("añade /api solo si hace falta", () => {
    expect(rutaApi("/auth/yo")).toBe("/api/auth/yo");
    expect(rutaApi("perfiles")).toBe("/api/perfiles");
    expect(rutaApi("/api/salud")).toBe("/api/salud");
    expect(rutaApi("/apis")).toBe("/api/apis");
  });
});

describe("peticion", () => {
  it("pide al mismo origen con la cookie y JSON", async () => {
    const fetchFalso = simularFetch(json({ usuario: { id: "1" } }));
    const datos = await api.post<{ usuario: { id: string } }>("/auth/entrar", { correo: "a@b.es", contrasena: "x" });
    expect(datos).toEqual({ usuario: { id: "1" } });
    expect(fetchFalso).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFalso.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/auth/entrar");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
    expect(init.headers).toMatchObject({ Accept: "application/json", "Content-Type": "application/json" });
    expect(init.body).toBe(JSON.stringify({ correo: "a@b.es", contrasena: "x" }));
  });

  it("un GET no lleva cuerpo ni Content-Type", async () => {
    const fetchFalso = simularFetch(json({ idiomas: [] }));
    await api.get("/idiomas");
    const [, init] = fetchFalso.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.method).toBe("GET");
    expect(init.body).toBeUndefined();
    expect(init.headers).not.toHaveProperty("Content-Type");
  });

  it("204 o cuerpo vacío dan undefined", async () => {
    simularFetch(new Response(null, { status: 204 }));
    await expect(api.delete("/sesiones/x")).resolves.toBeUndefined();
    simularFetch(new Response("", { status: 200 }));
    await expect(peticion("/auth/salir", { metodo: "POST" })).resolves.toBeUndefined();
  });

  it("convierte el error de la API en ErrorApi con su código y su mensaje", async () => {
    simularFetch(
      json(
        { error: { codigo: "credenciales_invalidas", mensaje: "El correo o la contraseña no son correctos." } },
        401,
      ),
    );
    const error = await capturar(api.post("/auth/entrar", {}));
    expect(error).toMatchObject({ estado: 401, codigo: "credenciales_invalidas", mensaje: "El correo o la contraseña no son correctos." });
    expect(error.message).toBe(error.mensaje);
    expect(error.campos).toBeUndefined();
    expect(esErrorDeSesion(error)).toBe(false);
  });

  it("incluye los campos de datos_invalidos", async () => {
    simularFetch(
      json(
        { error: { codigo: "datos_invalidos", mensaje: "Revisa el formulario.", campos: { correo: "Escribe un correo válido." } } },
        400,
      ),
    );
    const error = await capturar(api.post("/auth/registro", {}));
    expect(error.campos).toEqual({ correo: "Escribe un correo válido." });
  });

  it("lee Retry-After en 429", async () => {
    simularFetch(json({ error: { codigo: "demasiados_intentos", mensaje: "Espera un poco." } }, 429, { "Retry-After": "30" }));
    const error = await capturar(api.post("/auth/entrar", {}));
    expect(error.reintentarEnSegundos).toBe(30);
  });

  it("si la respuesta no es JSON, mensaje en español por defecto", async () => {
    simularFetch(new Response("<html>Bad Gateway</html>", { status: 502, headers: { "Content-Type": "text/html" } }));
    const error = await capturar(api.get("/perfiles"));
    expect(error).toMatchObject({ estado: 502, codigo: "respuesta_invalida", mensaje: mensajePorDefecto(502) });
    expect(error.mensaje).toMatch(/no responde/);
  });

  it("si el JSON no tiene la forma de error, también mensaje por defecto", async () => {
    simularFetch(json({ mensaje: "otra cosa" }, 500));
    const error = await capturar(api.get("/perfiles"));
    expect(error).toMatchObject({ estado: 500, codigo: "respuesta_invalida" });
    expect(error.mensaje).toMatch(/error 500/);
  });

  it("si la API manda un mensaje vacío, usa el de por defecto", async () => {
    simularFetch(json({ error: { codigo: "sin_sesion", mensaje: "  " } }, 401));
    const error = await capturar(api.get("/auth/yo"));
    expect(error.codigo).toBe("sin_sesion");
    expect(error.mensaje).toBe(mensajePorDefecto(401));
    expect(esErrorDeSesion(error)).toBe(true);
  });

  it("sin conexión: estado 0 y mensaje en español", async () => {
    simularFetch(() => Promise.reject(new TypeError("Failed to fetch")));
    const error = await capturar(api.get("/perfiles"));
    expect(error).toMatchObject({ estado: 0, codigo: "sin_conexion", mensaje: MENSAJE_SIN_CONEXION });
  });

  it("una cancelación se relanza tal cual, no como ErrorApi", async () => {
    const controlador = new AbortController();
    const cancelacion = new DOMException("Cancelada", "AbortError");
    simularFetch(() => {
      controlador.abort();
      return Promise.reject(cancelacion);
    });
    await expect(api.get("/perfiles", controlador.signal)).rejects.toBe(cancelacion);
  });

  it("una respuesta correcta que no es JSON da ErrorApi", async () => {
    simularFetch(new Response("no es json", { status: 200 }));
    const error = await capturar(api.get("/perfiles"));
    expect(error.codigo).toBe("respuesta_invalida");
  });
});

describe("mensajePorDefecto", () => {
  it("siempre en español y concreto", () => {
    for (const estado of [400, 401, 403, 404, 409, 429, 500, 502, 503, 504]) {
      expect(mensajePorDefecto(estado)).toMatch(/\.$/);
    }
  });
});
