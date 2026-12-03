/**
 * Cliente HTTP del servicio de voz (`voz/`, contrato en `voz/README.md`; ADR 0011 y 0013). Solo lo usa la API, por
 * la red interna de Docker, y traduce sus respuestas y errores a los de la API (`docs/API.md`, en español).
 *
 * - El audio y el texto solo pasan por la memoria: no se escriben en disco ni en los registros. Un fallo se
 *   registra con el motivo, el estado HTTP y el código del servicio (`registrarFalloVoz`), nada más.
 * - `disponible()` pregunta a `/salud` con una caché corta: la web lo consulta para enseñar el micrófono y no
 *   tiene sentido despertar al servicio en cada carga de página.
 * - Sin `VOZ_URL` la voz está desactivada: `disponible()` es `false` y el resto lanza `503 voz_no_disponible`.
 */
import { z } from "zod";
import { ErrorApi } from "../errores.js";
import { registrarFalloVoz } from "../registro.js";

const esquemaPalabra = z.object({
  inicio: z.number(),
  fin: z.number(),
  texto: z.string(),
  confianza: z.number().min(0).max(1),
});

/** Respuesta de `POST /transcribir` (se valida: el servicio es otro programa). */
export const esquemaRespuestaTranscribir = z.object({
  texto: z.string(),
  idioma: z.string(),
  duracionSegundos: z.number().nonnegative(),
  segmentos: z.array(
    z.object({
      inicio: z.number(),
      fin: z.number(),
      texto: z.string(),
      confianza: z.number().min(0).max(1),
      palabras: z.array(esquemaPalabra),
    }),
  ),
});
export type RespuestaTranscribir = z.infer<typeof esquemaRespuestaTranscribir>;

/** Formatos en los que el servicio devuelve la voz sintetizada, con su `Content-Type`. */
export const FORMATOS_AUDIO_VOZ = { ogg: "audio/ogg", wav: "audio/wav" } as const;
export type FormatoAudioVoz = keyof typeof FORMATOS_AUDIO_VOZ;

export interface ServicioVoz {
  /** Hay `VOZ_URL` (aunque el servicio pueda no estar respondiendo). */
  readonly activado: boolean;
  /** El servicio responde a `/salud`. Con caché corta. */
  disponible(): Promise<boolean>;
  /** Transcribe el audio (tal cual, con su tipo base, p. ej. `audio/webm`) en el idioma dado. */
  transcribir(audio: Buffer, tipo: string, idioma: string, señal?: AbortSignal): Promise<RespuestaTranscribir>;
  /**
   * Lee el texto con la voz por defecto del idioma. Devuelve Ogg/Opus o, con `formato: "wav"`, WAV (la app en iOS,
   * que no reproduce Ogg; ADR 0018).
   */
  sintetizar(texto: string, idioma: string, señal?: AbortSignal, formato?: FormatoAudioVoz): Promise<Buffer>;
}

export const MENSAJES_VOZ = {
  desactivada:
    "La voz no está activada en esta instalación. Puedes seguir escribiendo; para activarla, arranca con " +
    "docker compose --profile voz up -d --build.",
  noDisponible: "El servicio de voz no responde ahora mismo. Puedes seguir escribiendo y volver a probar en un momento.",
  idioma: "La voz todavía no está disponible para este idioma. Puedes seguir escribiendo.",
  ocupada: "El servicio de voz está ocupado con otro audio. Espera unos segundos y vuelve a intentarlo.",
  audioInvalido:
    "No se ha podido leer la grabación. Vuelve a grabar; si sigue pasando, prueba con otro navegador.",
  demasiadoLargo: "La grabación es demasiado larga. Graba frases más cortas (de menos de un minuto) y envíalas por partes.",
  demasiadoGrande: "La grabación pesa demasiado. Graba frases más cortas y envíalas por partes.",
} as const;

export const errorVozDesactivada = () => new ErrorApi(503, "voz_no_disponible", MENSAJES_VOZ.desactivada);
export const errorVozNoDisponible = (estado = 502) => new ErrorApi(estado, "voz_no_disponible", MENSAJES_VOZ.noDisponible);
export const errorAudioInvalido = (estado = 415) => new ErrorApi(estado, "audio_invalido", MENSAJES_VOZ.audioInvalido);
export const errorAudioDemasiadoGrande = () => new ErrorApi(413, "audio_demasiado_grande", MENSAJES_VOZ.demasiadoGrande);

/** Error de la API que corresponde a una respuesta de error del servicio (estado y `codigo`). */
export function errorDeServicio(estado: number, codigo: string | undefined): ErrorApi {
  if (estado === 503 && codigo === "voz_ocupada") {
    return new ErrorApi(503, "voz_ocupada", MENSAJES_VOZ.ocupada, undefined, { "Retry-After": "5" });
  }
  switch (codigo) {
    case "audio_demasiado_largo":
      return new ErrorApi(413, "audio_demasiado_largo", MENSAJES_VOZ.demasiadoLargo);
    case "audio_demasiado_grande":
      return errorAudioDemasiadoGrande();
    case "audio_vacio":
    case "cuerpo_incompleto":
      return errorAudioInvalido(400);
    case "audio_no_valido":
    case "tipo_no_admitido":
      return errorAudioInvalido(415);
    case "idioma_no_valido":
    case "voz_no_valida":
      return new ErrorApi(409, "voz_no_disponible", MENSAJES_VOZ.idioma);
    default:
      return errorVozNoDisponible();
  }
}

export type OpcionesServicioVoz = {
  /** Cuánto vale una respuesta de `/salud`: bien, 30 s; mal, 5 s (para notar pronto que ha vuelto). */
  msCacheBien?: number;
  msCacheMal?: number;
  /** Tiempo máximo de cada llamada. Transcribir incluye la espera de turno del servicio (hasta 30 s). */
  msSalud?: number;
  msTranscribir?: number;
  msSintetizar?: number;
  ahora?: () => number;
};

const POR_DEFECTO: Required<Omit<OpcionesServicioVoz, "ahora">> = {
  msCacheBien: 30_000,
  msCacheMal: 5_000,
  msSalud: 3_000,
  msTranscribir: 120_000,
  msSintetizar: 60_000,
};

/** Señal que se cancela al pasar `ms` o al cancelarse la del cliente. */
const conTiempo = (ms: number, señal?: AbortSignal): AbortSignal =>
  señal ? AbortSignal.any([señal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms);

async function codigoDeError(respuesta: Response): Promise<string | undefined> {
  try {
    const cuerpo = (await respuesta.json()) as { error?: { codigo?: unknown } };
    return typeof cuerpo.error?.codigo === "string" ? cuerpo.error.codigo : undefined;
  } catch {
    return undefined;
  }
}

/** Servicio de voz desactivado (sin `VOZ_URL`). */
const DESACTIVADO: ServicioVoz = {
  activado: false,
  disponible: () => Promise.resolve(false),
  transcribir: () => Promise.reject(errorVozDesactivada()),
  sintetizar: () => Promise.reject(errorVozDesactivada()),
};

export function crearServicioVoz(url: string | null | undefined, opciones: OpcionesServicioVoz = {}): ServicioVoz {
  if (!url) return DESACTIVADO;
  const base = url.replace(/\/+$/, "");
  const o = { ...POR_DEFECTO, ...opciones };
  const ahora = opciones.ahora ?? Date.now;
  let salud: { valor: boolean; hasta: number } | null = null;
  let comprobando: Promise<boolean> | null = null;

  /** Hace la petición; un fallo de red o el tiempo agotado es `voz_no_disponible` (o se relanza si canceló el cliente). */
  async function llamar(ruta: string, init: RequestInit, ms: number, señal?: AbortSignal): Promise<Response> {
    let respuesta: Response;
    try {
      respuesta = await fetch(`${base}${ruta}`, { ...init, signal: conTiempo(ms, señal) });
    } catch (error) {
      if (señal?.aborted) throw error;
      const motivo = (error as { name?: unknown } | null)?.name === "TimeoutError" ? "tiempo_agotado" : "sin_conexion";
      registrarFalloVoz({ motivo, ruta });
      salud = { valor: false, hasta: ahora() + o.msCacheMal };
      throw errorVozNoDisponible();
    }
    if (!respuesta.ok) {
      const codigo = await codigoDeError(respuesta);
      const error = errorDeServicio(respuesta.status, codigo);
      // Lo esperable (audio no válido, ocupado) no es un fallo del servicio; el resto, sí.
      if (error.codigo === "voz_no_disponible" && error.estado === 502) {
        registrarFalloVoz({ motivo: "respuesta_de_error", ruta, estado: respuesta.status, codigo });
      }
      throw error;
    }
    return respuesta;
  }

  async function comprobarSalud(): Promise<boolean> {
    try {
      const respuesta = await fetch(`${base}/salud`, { signal: AbortSignal.timeout(o.msSalud) });
      const cuerpo = respuesta.ok ? ((await respuesta.json()) as { estado?: unknown }) : null;
      return cuerpo?.estado === "ok";
    } catch {
      return false;
    }
  }

  return {
    activado: true,

    async disponible() {
      if (salud && salud.hasta > ahora()) return salud.valor;
      // Varias peticiones a la vez comparten la misma comprobación.
      comprobando ??= comprobarSalud().then((valor) => {
        salud = { valor, hasta: ahora() + (valor ? o.msCacheBien : o.msCacheMal) };
        comprobando = null;
        return valor;
      });
      return comprobando;
    },

    async transcribir(audio, tipo, idioma, señal) {
      const ruta = "/transcribir";
      const respuesta = await llamar(
        `${ruta}?idioma=${encodeURIComponent(idioma)}`,
        { method: "POST", headers: { "Content-Type": tipo }, body: new Uint8Array(audio) },
        o.msTranscribir,
        señal,
      );
      let json: unknown;
      try {
        json = await respuesta.json();
      } catch {
        json = undefined;
      }
      const resultado = esquemaRespuestaTranscribir.safeParse(json);
      if (!resultado.success) {
        registrarFalloVoz({ motivo: "respuesta_invalida", ruta });
        throw errorVozNoDisponible();
      }
      return resultado.data;
    },

    async sintetizar(texto, idioma, señal, formato = "ogg") {
      const ruta = "/sintetizar";
      const respuesta = await llamar(
        ruta,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ texto, idioma, formato }) },
        o.msSintetizar,
        señal,
      );
      if (!(respuesta.headers.get("content-type") ?? "").startsWith(FORMATOS_AUDIO_VOZ[formato])) {
        registrarFalloVoz({ motivo: "respuesta_invalida", ruta });
        throw errorVozNoDisponible();
      }
      return Buffer.from(await respuesta.arrayBuffer());
    },
  };
}
