/**
 * Cliente HTTP de la API (`docs/API.md`). Siempre al mismo origen (`/api/*`, que Next.js reenvía a la
 * API), con la cookie de sesión y JSON. Todo fallo llega como `ErrorApi`, con un mensaje en español que
 * se puede enseñar tal cual: el de la API si lo manda, o uno concreto si no.
 */
import type { CuerpoError } from "@/lib/tipos";

/** Códigos propios del cliente, para fallos en los que la API no llegó a contestar con su formato. */
export const CODIGOS_CLIENTE = {
  sinConexion: "sin_conexion",
  respuestaInvalida: "respuesta_invalida",
} as const;

export class ErrorApi extends Error {
  /** Estado HTTP; 0 si no hubo respuesta (sin conexión). */
  readonly estado: number;
  /** Código de `docs/API.md` (`credenciales_invalidas`, `sin_sesion`…) o uno de `CODIGOS_CLIENTE`. */
  readonly codigo: string;
  /** Mensaje en español para la persona: qué ha pasado y qué hacer. */
  readonly mensaje: string;
  /** Solo en `400 datos_invalidos`: mensaje por campo del formulario. */
  readonly campos?: Record<string, string>;
  /** Con `429`, segundos que pide esperar la API (cabecera `Retry-After`). */
  readonly reintentarEnSegundos?: number;

  constructor(datos: {
    estado: number;
    codigo: string;
    mensaje: string;
    campos?: Record<string, string>;
    reintentarEnSegundos?: number;
  }) {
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
  "No se ha podido conectar con LTECH. Comprueba tu conexión a internet e inténtalo otra vez.";

/** Mensaje cuando la respuesta no trae un error con el formato de la API (p. ej. un 502 del proxy). */
export function mensajePorDefecto(estado: number): string {
  if (estado === 401) return "Tu sesión ha terminado. Vuelve a entrar para continuar.";
  if (estado === 403) return "No tienes permiso para hacer esto.";
  if (estado === 404) return "No se ha encontrado lo que buscabas. Puede que se haya borrado.";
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

function segundosDeEspera(respuesta: Response): number | undefined {
  const valor = respuesta.headers.get("Retry-After");
  if (valor === null || valor.trim() === "") return undefined;
  const segundos = Number(valor);
  return Number.isFinite(segundos) && segundos >= 0 ? segundos : undefined;
}

/** Convierte una respuesta no correcta (4xx, 5xx) en `ErrorApi`. Lee el cuerpo. */
export async function errorDesdeRespuesta(respuesta: Response): Promise<ErrorApi> {
  let cuerpo: unknown = null;
  try {
    cuerpo = await respuesta.json();
  } catch {
    // Sin cuerpo o no es JSON (p. ej. una página de error del proxy): mensaje por defecto.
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
  return new ErrorApi({
    estado: respuesta.status,
    codigo: CODIGOS_CLIENTE.respuestaInvalida,
    mensaje: mensajePorDefecto(respuesta.status),
    reintentarEnSegundos,
  });
}

export type MetodoHttp = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface OpcionesPeticion {
  metodo?: MetodoHttp;
  /** Se envía como JSON. */
  cuerpo?: unknown;
  /** Se envía tal cual, con su tipo como `Content-Type` (p. ej. una grabación de audio). Excluye `cuerpo`. */
  cuerpoBinario?: Blob;
  /** Para cancelar (TanStack Query pasa la suya a `queryFn`). */
  senal?: AbortSignal;
  /** Cabeceras extra (p. ej. `Accept: text/event-stream`). */
  cabeceras?: Record<string, string>;
}

/** Ruta absoluta en la API: `"/auth/yo"` → `"/api/auth/yo"`. Acepta también rutas que ya empiezan por `/api/`. */
export function rutaApi(ruta: string): string {
  const conBarra = ruta.startsWith("/") ? ruta : `/${ruta}`;
  return conBarra === "/api" || conBarra.startsWith("/api/") ? conBarra : `/api${conBarra}`;
}

/**
 * Hace la petición y devuelve la `Response` si es correcta (2xx). Si no, lanza `ErrorApi`. Una
 * cancelación (`AbortError`) se relanza tal cual, para que quien canceló pueda distinguirla.
 */
export async function abrirPeticion(ruta: string, opciones: OpcionesPeticion = {}): Promise<Response> {
  const { metodo = "GET", cuerpo, cuerpoBinario, senal, cabeceras } = opciones;
  let respuesta: Response;
  try {
    respuesta = await fetch(rutaApi(ruta), {
      method: metodo,
      credentials: "include",
      headers: {
        Accept: "application/json",
        ...(cuerpoBinario ? { "Content-Type": cuerpoBinario.type || "application/octet-stream" } : {}),
        ...(cuerpo !== undefined && !cuerpoBinario ? { "Content-Type": "application/json" } : {}),
        ...cabeceras,
      },
      body: cuerpoBinario ?? (cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined),
      signal: senal,
    });
  } catch (error) {
    if (senal?.aborted) throw error;
    throw new ErrorApi({ estado: 0, codigo: CODIGOS_CLIENTE.sinConexion, mensaje: MENSAJE_SIN_CONEXION });
  }
  if (!respuesta.ok) throw await errorDesdeRespuesta(respuesta);
  return respuesta;
}

/** Petición JSON. Devuelve el cuerpo ya interpretado; `undefined` si la respuesta no tiene cuerpo (204). */
export async function peticion<T>(ruta: string, opciones: OpcionesPeticion = {}): Promise<T> {
  const respuesta = await abrirPeticion(ruta, opciones);
  if (respuesta.status === 204) return undefined as T;
  const texto = await respuesta.text();
  if (texto.trim() === "") return undefined as T;
  try {
    return JSON.parse(texto) as T;
  } catch {
    throw new ErrorApi({
      estado: respuesta.status,
      codigo: CODIGOS_CLIENTE.respuestaInvalida,
      mensaje: "El servidor ha respondido algo que no se puede leer. Inténtalo otra vez en un momento.",
    });
  }
}

/** Atajos por método. */
export const api = {
  get: <T>(ruta: string, senal?: AbortSignal) => peticion<T>(ruta, { senal }),
  post: <T>(ruta: string, cuerpo?: unknown, senal?: AbortSignal) => peticion<T>(ruta, { metodo: "POST", cuerpo, senal }),
  put: <T>(ruta: string, cuerpo?: unknown, senal?: AbortSignal) => peticion<T>(ruta, { metodo: "PUT", cuerpo, senal }),
  patch: <T>(ruta: string, cuerpo?: unknown, senal?: AbortSignal) => peticion<T>(ruta, { metodo: "PATCH", cuerpo, senal }),
  delete: <T = void>(ruta: string, senal?: AbortSignal) => peticion<T>(ruta, { metodo: "DELETE", senal }),
};

/** Si el error es de sesión (no hay, ha caducado o por inactividad): la interfaz debe mandar a «Entrar». */
export function esErrorDeSesion(error: unknown): boolean {
  return error instanceof ErrorApi && error.estado === 401 && error.codigo !== "credenciales_invalidas";
}
