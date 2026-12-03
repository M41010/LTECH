/**
 * Cliente HTTP de la API para la app (`docs/API.md`). Habla con la web de LTECH, que reenvía `/api/*` a la API, y
 * se identifica con `Authorization: Bearer <token>` (ADR 0014): sin cookies y sin `Origin`.
 *
 * Sin React ni módulos nativos: el `fetch` se inyecta (en la app, el de `expo/fetch`, que además lee el cuerpo en
 * streaming; en las pruebas, uno falso). Todo fallo llega como `ErrorApi` con un mensaje en español que se puede
 * enseñar tal cual: el de la API si lo manda, o uno concreto si no.
 */
import type { CuerpoError } from "@nucleo/tipos";

/** Lo que la app usa de una respuesta: lo cumplen el `Response` del navegador y el de `expo/fetch`. */
export interface RespuestaHttp {
  ok: boolean;
  status: number;
  headers: { get(nombre: string): string | null };
  text(): Promise<string>;
  /** El cuerpo en bytes (el audio de la voz). Lo tienen el `Response` del navegador y el de `expo/fetch`. */
  arrayBuffer?(): Promise<ArrayBuffer>;
  body?: ReadableStream<Uint8Array> | null;
}

export interface PeticionHttp {
  method: string;
  headers: Record<string, string>;
  /** JSON en texto o bytes (una grabación, ADR 0018). */
  body?: string | Uint8Array<ArrayBuffer>;
  signal?: AbortSignal;
}

export type FetchApi = (url: string, peticion: PeticionHttp) => Promise<RespuestaHttp>;

/** Códigos propios de la app, para fallos en los que la API no llegó a contestar con su formato. */
export const CODIGOS_CLIENTE = {
  sinConexion: "sin_conexion",
  sinRespuesta: "sin_respuesta",
  respuestaInvalida: "respuesta_invalida",
} as const;

/** Los `codigo` del 401 que significan que la sesión ya no vale (no `credenciales_invalidas`, que es al entrar). */
export const CODIGOS_FIN_SESION: readonly string[] = ["sin_sesion", "caducada", "inactividad"];

export class ErrorApi extends Error {
  /** Estado HTTP; 0 si no hubo respuesta. */
  readonly estado: number;
  /** Código de `docs/API.md` o uno de `CODIGOS_CLIENTE`. */
  readonly codigo: string;
  /** Mensaje en español para la persona: qué ha pasado y qué hacer. */
  readonly mensaje: string;
  /** Solo en `400 datos_invalidos`: mensaje por campo. */
  readonly campos?: Record<string, string>;
  /** Con `429`, los segundos que pide esperar la API (`Retry-After`). */
  readonly reintentarEnSegundos?: number;

  constructor(datos: { estado: number; codigo: string; mensaje: string; campos?: Record<string, string>; reintentarEnSegundos?: number }) {
    super(datos.mensaje);
    this.name = "ErrorApi";
    this.estado = datos.estado;
    this.codigo = datos.codigo;
    this.mensaje = datos.mensaje;
    if (datos.campos) this.campos = datos.campos;
    if (datos.reintentarEnSegundos !== undefined) this.reintentarEnSegundos = datos.reintentarEnSegundos;
  }
}

export const MENSAJE_SIN_CONEXION =
  "No se ha podido conectar con LTECH. Comprueba el wifi o los datos y que la dirección del servidor es la correcta.";
export const MENSAJE_SIN_RESPUESTA = "LTECH está tardando demasiado en responder. Inténtalo otra vez en un momento.";

/** Mensaje cuando la respuesta no trae un error con el formato de la API (p. ej. un 502 de un proxy). */
export function mensajePorDefecto(estado: number): string {
  if (estado === 401) return "Tu sesión ha terminado. Vuelve a entrar para continuar.";
  if (estado === 403) return "No tienes permiso para hacer esto.";
  if (estado === 404) return "No se ha encontrado lo que buscabas. Puede que se haya borrado o que la dirección del servidor no sea la de LTECH.";
  if (estado === 429) return "Has hecho demasiados intentos seguidos. Espera un poco e inténtalo otra vez.";
  if (estado === 502 || estado === 503 || estado === 504) {
    return "El servidor de LTECH no responde ahora mismo. Espera un momento e inténtalo otra vez.";
  }
  return `El servidor ha respondido algo inesperado (error ${estado}). Inténtalo otra vez en un momento.`;
}

function esCuerpoError(valor: unknown): valor is CuerpoError {
  if (typeof valor !== "object" || valor === null || !("error" in valor)) return false;
  const error = (valor as { error: unknown }).error;
  return (
    typeof error === "object" &&
    error !== null &&
    typeof (error as { codigo?: unknown }).codigo === "string" &&
    typeof (error as { mensaje?: unknown }).mensaje === "string"
  );
}

function segundosDeEspera(respuesta: RespuestaHttp): number | undefined {
  const valor = respuesta.headers.get("retry-after");
  if (valor === null || valor.trim() === "") return undefined;
  const segundos = Number(valor);
  return Number.isFinite(segundos) && segundos >= 0 ? segundos : undefined;
}

/** Convierte una respuesta no correcta (4xx, 5xx) en `ErrorApi`. Lee el cuerpo. */
export async function errorDesdeRespuesta(respuesta: RespuestaHttp): Promise<ErrorApi> {
  let cuerpo: unknown = null;
  try {
    cuerpo = JSON.parse(await respuesta.text());
  } catch {
    // Sin cuerpo o no es JSON (una página de error de un proxy): mensaje por defecto.
  }
  const reintentarEnSegundos = segundosDeEspera(respuesta);
  if (esCuerpoError(cuerpo)) {
    const { codigo, mensaje, campos } = cuerpo.error;
    return new ErrorApi({
      estado: respuesta.status,
      codigo,
      mensaje: mensaje.trim() || mensajePorDefecto(respuesta.status),
      campos: campos && typeof campos === "object" ? campos : undefined,
      reintentarEnSegundos,
    });
  }
  return new ErrorApi({ estado: respuesta.status, codigo: CODIGOS_CLIENTE.respuestaInvalida, mensaje: mensajePorDefecto(respuesta.status), reintentarEnSegundos });
}

/** Si el error dice que la sesión ya no vale: la app vuelve a «Entrar». */
export function esErrorDeSesion(error: unknown): boolean {
  return error instanceof ErrorApi && error.estado === 401 && CODIGOS_FIN_SESION.includes(error.codigo);
}

/** El mensaje que se enseña para cualquier error. */
export function mensajeDeError(error: unknown): string {
  if (error instanceof ErrorApi) return error.mensaje;
  return "Algo ha fallado en la app. Inténtalo otra vez; si se repite, ciérrala y vuelve a abrirla.";
}

/** Ruta absoluta en la API: `"/auth/yo"` → `"/api/auth/yo"`. Acepta también las que ya empiezan por `/api/`. */
export function rutaApi(ruta: string): string {
  const conBarra = ruta.startsWith("/") ? ruta : `/${ruta}`;
  return conBarra === "/api" || conBarra.startsWith("/api/") ? conBarra : `/api${conBarra}`;
}

export type MetodoHttp = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface OpcionesPeticion {
  metodo?: MetodoHttp;
  /** Se envía como JSON. */
  cuerpo?: unknown;
  /** Se envía tal cual, con su `Content-Type` (una grabación). No se combina con `cuerpo`. */
  cuerpoBinario?: { datos: Uint8Array<ArrayBuffer>; tipo: string };
  senal?: AbortSignal;
  cabeceras?: Record<string, string>;
  /**
   * Plazo en milisegundos hasta dar la petición por perdida (`sin_respuesta`). Por defecto, 30 s; `null`, sin plazo
   * (el streaming del tutor o `finalizar`, que tarda lo que tarde la IA).
   */
  plazoMs?: number | null;
}

export const PLAZO_POR_DEFECTO_MS = 30_000;

export interface ConfigCliente {
  /** Dirección de la web de LTECH sin barra final (`http://192.168.1.20:3300`). */
  base: string;
  /** Token de la sesión de la app; sin él, peticiones sin `Authorization` (solo para entrar). */
  token?: string | null;
  fetch: FetchApi;
  /** Se llama cuando la API dice que la sesión ya no vale (401 `sin_sesion`, `caducada`, `inactividad`). */
  alCaducar?: (error: ErrorApi) => void;
}

export interface ClienteApi {
  /** Hace la petición y devuelve la respuesta si es 2xx (para el streaming); si no, lanza `ErrorApi`. */
  abrir(ruta: string, opciones?: OpcionesPeticion): Promise<RespuestaHttp>;
  /** Petición JSON: el cuerpo ya interpretado; `undefined` si no tiene (204). */
  pedir<T>(ruta: string, opciones?: OpcionesPeticion): Promise<T>;
  get<T>(ruta: string, senal?: AbortSignal): Promise<T>;
  post<T>(ruta: string, cuerpo?: unknown, opciones?: Omit<OpcionesPeticion, "metodo" | "cuerpo">): Promise<T>;
  put<T>(ruta: string, cuerpo?: unknown): Promise<T>;
  delete<T = void>(ruta: string): Promise<T>;
}

/** Une dos señales de cancelación (la de quien llama y la del plazo). */
function unirSenales(a: AbortSignal | undefined, b: AbortSignal | undefined): AbortSignal | undefined {
  if (!a) return b;
  if (!b) return a;
  const control = new AbortController();
  const abortar = () => control.abort();
  if (a.aborted || b.aborted) control.abort();
  a.addEventListener("abort", abortar, { once: true });
  b.addEventListener("abort", abortar, { once: true });
  return control.signal;
}

export function crearClienteApi({ base, token, fetch, alCaducar }: ConfigCliente): ClienteApi {
  async function abrir(ruta: string, opciones: OpcionesPeticion = {}): Promise<RespuestaHttp> {
    const { metodo = "GET", cuerpo, cuerpoBinario, senal, cabeceras, plazoMs = PLAZO_POR_DEFECTO_MS } = opciones;
    const plazo = plazoMs === null ? undefined : new AbortController();
    const temporizador = plazo ? setTimeout(() => plazo.abort(), plazoMs ?? PLAZO_POR_DEFECTO_MS) : undefined;
    let respuesta: RespuestaHttp;
    try {
      respuesta = await fetch(`${base}${rutaApi(ruta)}`, {
        method: metodo,
        headers: {
          Accept: "application/json",
          ...(cuerpoBinario ? { "Content-Type": cuerpoBinario.tipo } : cuerpo !== undefined ? { "Content-Type": "application/json" } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...cabeceras,
        },
        body: cuerpoBinario ? cuerpoBinario.datos : cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined,
        signal: unirSenales(senal, plazo?.signal),
      });
    } catch (error) {
      // Cancelada por quien llamó: se relanza tal cual para que pueda distinguirla.
      if (senal?.aborted) throw error;
      if (plazo?.signal.aborted) throw new ErrorApi({ estado: 0, codigo: CODIGOS_CLIENTE.sinRespuesta, mensaje: MENSAJE_SIN_RESPUESTA });
      throw new ErrorApi({ estado: 0, codigo: CODIGOS_CLIENTE.sinConexion, mensaje: MENSAJE_SIN_CONEXION });
    } finally {
      if (temporizador !== undefined) clearTimeout(temporizador);
    }
    if (!respuesta.ok) {
      const error = await errorDesdeRespuesta(respuesta);
      if (token && esErrorDeSesion(error)) alCaducar?.(error);
      throw error;
    }
    return respuesta;
  }

  async function pedir<T>(ruta: string, opciones: OpcionesPeticion = {}): Promise<T> {
    const respuesta = await abrir(ruta, opciones);
    if (respuesta.status === 204) return undefined as T;
    const texto = await respuesta.text();
    if (texto.trim() === "") return undefined as T;
    try {
      return JSON.parse(texto) as T;
    } catch {
      throw new ErrorApi({
        estado: respuesta.status,
        codigo: CODIGOS_CLIENTE.respuestaInvalida,
        mensaje: "El servidor ha respondido algo que no se puede leer. Comprueba que la dirección es la de LTECH.",
      });
    }
  }

  return {
    abrir,
    pedir,
    get: (ruta, senal) => pedir(ruta, { senal }),
    post: (ruta, cuerpo, opciones = {}) => pedir(ruta, { ...opciones, metodo: "POST", cuerpo }),
    put: (ruta, cuerpo) => pedir(ruta, { metodo: "PUT", cuerpo }),
    delete: (ruta) => pedir(ruta, { metodo: "DELETE" }),
  };
}
