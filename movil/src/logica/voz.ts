/**
 * Voz en el chat de la app (ADR 0013 y 0018), sin React ni módulos nativos para poder probarla: el estado de la
 * grabación, el permiso del micrófono, la transcripción, las palabras dudosas, la preferencia «Leer respuestas en voz
 * alta» y el reproductor de los mensajes del tutor (uno a la vez, por partes).
 *
 * Es el mismo modelo que el de la web (`web/src/cliente/voz.ts`); no se importa de allí porque esa carpeta no es
 * núcleo (ADR 0002). Lo que cambia: la grabación es un archivo M4A (AAC) en la caché de la app, que se lee, se manda y
 * se borra; y el audio del tutor se escribe en un archivo temporal para reproducirlo y se borra al terminar.
 */
import type { PalabraDudosa, Transcripcion } from "@nucleo/tipos";
import { type ClienteApi, CODIGOS_CLIENTE, ErrorApi } from "./api";

// ---- Grabación ----

/** Duración máxima de una grabación: al llegar, se para sola y se transcribe (como en la web). */
export const MAX_SEGUNDOS_GRABACION = 60;
/** Menos que esto no se manda (un toque sin querer al botón). */
export const MIN_MS_GRABACION = 600;
/**
 * La app graba M4A con AAC (lo que graban de serie Android e iOS). La API lo acepta como `audio/mp4` y el servicio de
 * voz lo reconoce por su firma (`ftyp`). Mono a 64 kbit/s: unos 480 KB por minuto, lejos de `VOZ_MAX_MB_AUDIO`.
 */
export const TIPO_GRABACION = "audio/mp4";
export const BITS_POR_SEGUNDO_GRABACION = 64_000;
/** Plazo de una petición de voz: el servicio atiende de una en una y puede hacer esperar hasta 30 s (ADR 0011). */
export const PLAZO_VOZ_MS = 90_000;

export type FaseGrabacion = "inactiva" | "pidiendo" | "grabando" | "transcribiendo";

export interface EstadoGrabacion {
  fase: FaseGrabacion;
  /** `Date.now()` al empezar a grabar. */
  inicio: number | null;
  /** Mensaje en español del último fallo (permiso, micrófono, transcripción). */
  error: string | null;
}

export type AccionGrabacion =
  | { tipo: "pedir" }
  | { tipo: "empezar"; ahora: number }
  | { tipo: "parar" }
  | { tipo: "terminar" }
  | { tipo: "fallo"; mensaje: string }
  | { tipo: "limpiar" };

export const ESTADO_GRABACION_INICIAL: EstadoGrabacion = { fase: "inactiva", inicio: null, error: null };

export function reducirGrabacion(estado: EstadoGrabacion, accion: AccionGrabacion): EstadoGrabacion {
  switch (accion.tipo) {
    case "pedir":
      return estado.fase === "inactiva" ? { fase: "pidiendo", inicio: null, error: null } : estado;
    case "empezar":
      return estado.fase === "pidiendo" ? { fase: "grabando", inicio: accion.ahora, error: null } : estado;
    case "parar":
      return estado.fase === "grabando" ? { ...estado, fase: "transcribiendo" } : estado;
    case "terminar":
      return { fase: "inactiva", inicio: null, error: null };
    case "fallo":
      return { fase: "inactiva", inicio: null, error: accion.mensaje };
    case "limpiar":
      return { ...estado, error: null };
  }
}

/** Segundos grabados (enteros, sin pasar del máximo). */
export function segundosGrabados(estado: EstadoGrabacion, ahora: number): number {
  if (estado.inicio === null) return 0;
  return Math.min(MAX_SEGUNDOS_GRABACION, Math.max(0, Math.floor((ahora - estado.inicio) / 1000)));
}

/** «0:07». */
export function formatoDuracion(segundos: number): string {
  return `${Math.floor(segundos / 60)}:${String(segundos % 60).padStart(2, "0")}`;
}

export const MENSAJE_GRABACION_CORTA = "La grabación ha sido demasiado corta. Pulsa el micrófono, habla y vuelve a pulsarlo para terminar.";
export const MENSAJE_SIN_TEXTO = "No se ha entendido nada en la grabación. Habla cerca del micrófono y vuelve a intentarlo.";
export const MENSAJE_FALLO_GRABACION =
  "No se ha podido grabar. Comprueba que ninguna otra aplicación está usando el micrófono (una llamada, otra grabadora) y vuelve a intentarlo.";
export const MENSAJE_FALLO_TRANSCRIPCION = "No se ha podido transcribir la grabación. Vuelve a intentarlo.";

// ---- Permiso del micrófono ----

/** Lo que devuelven `getRecordingPermissionsAsync` y `requestRecordingPermissionsAsync` de `expo-audio`. */
export interface RespuestaPermiso {
  granted: boolean;
  canAskAgain: boolean;
}

/**
 * - `concedido`: se puede grabar.
 * - `pedir`: aún no se ha pedido o se puede volver a pedir: antes, la app explica para qué lo quiere.
 * - `bloqueado`: el sistema ya no deja preguntar; solo se puede activar en los ajustes del teléfono.
 */
export type EstadoPermiso = "concedido" | "pedir" | "bloqueado";

export function estadoPermiso(respuesta: RespuestaPermiso): EstadoPermiso {
  if (respuesta.granted) return "concedido";
  return respuesta.canAskAgain ? "pedir" : "bloqueado";
}

/** Lo que se enseña antes de que el sistema pregunte (y lo que dice el aviso del sistema en iOS, `app.json`). */
export const EXPLICACION_MICROFONO =
  "Para dictar, LTECH necesita el micrófono. Solo lo usa mientras grabas: lo que dices se pasa a texto en tu servidor de LTECH y lo revisas antes de enviarlo. El audio no se guarda en ningún sitio.";
export const MENSAJE_PERMISO_DENEGADO =
  "Sin permiso para el micrófono no se puede dictar. Puedes seguir escribiendo, o pulsar otra vez el micrófono para darlo.";
export const MENSAJE_PERMISO_BLOQUEADO =
  "El micrófono está desactivado para LTECH. Actívalo en los ajustes del teléfono (Permisos → Micrófono) y vuelve a pulsar el micrófono. Mientras tanto, puedes seguir escribiendo.";

// ---- Transcripción ----

function esTranscripcion(valor: unknown): valor is Transcripcion {
  if (typeof valor !== "object" || valor === null) return false;
  const t = valor as Partial<Transcripcion>;
  return (
    typeof t.texto === "string" &&
    Array.isArray(t.palabrasDudosas) &&
    t.palabrasDudosas.every((p) => typeof p?.palabra === "string" && typeof p.confianza === "number")
  );
}

/** Manda la grabación (los bytes del M4A) a la API y devuelve el texto con sus palabras dudosas. No guarda nada. */
export async function transcribirGrabacion(
  api: ClienteApi,
  sesionId: string,
  datos: Uint8Array<ArrayBuffer>,
  senal?: AbortSignal,
): Promise<Transcripcion> {
  const respuesta = await api.pedir<unknown>(`/sesiones/${encodeURIComponent(sesionId)}/transcripcion`, {
    metodo: "POST",
    cuerpoBinario: { datos, tipo: TIPO_GRABACION },
    senal,
    plazoMs: PLAZO_VOZ_MS,
  });
  if (!esTranscripcion(respuesta)) {
    throw new ErrorApi({ estado: 200, codigo: CODIGOS_CLIENTE.respuestaInvalida, mensaje: MENSAJE_FALLO_TRANSCRIPCION });
  }
  return respuesta;
}

/** Junta lo que ya había escrito la persona con lo dictado. */
export function anadirDictado(texto: string, dictado: string): string {
  const limpio = dictado.trim();
  if (!limpio) return texto;
  if (!texto.trim()) return limpio;
  return `${texto.replace(/\s+$/, "")} ${limpio}`;
}

// ---- Palabras dudosas ----

export type TrozoMarcado = { texto: string; dudosa: boolean };

const PALABRA = /[\p{L}\p{M}\p{N}]+(?:['’-][\p{L}\p{M}\p{N}]+)*/gu;
const clave = (palabra: string) => palabra.toLocaleLowerCase().replace(/’/g, "'");

/** Parte el texto en trozos marcando las palabras dudosas que siguen en él (sin distinguir mayúsculas). */
export function marcarDudosas(texto: string, dudosas: readonly PalabraDudosa[]): TrozoMarcado[] {
  const buscadas = new Set(dudosas.map((d) => clave(d.palabra)));
  if (buscadas.size === 0 || texto === "") return texto ? [{ texto, dudosa: false }] : [];
  const trozos: TrozoMarcado[] = [];
  let desde = 0;
  for (const m of texto.matchAll(PALABRA)) {
    if (!buscadas.has(clave(m[0]))) continue;
    const i = m.index ?? 0;
    if (i > desde) trozos.push({ texto: texto.slice(desde, i), dudosa: false });
    trozos.push({ texto: m[0], dudosa: true });
    desde = i + m[0].length;
  }
  if (desde < texto.length) trozos.push({ texto: texto.slice(desde), dudosa: false });
  return trozos;
}

/** Las palabras dudosas que siguen en el texto (lo que se manda con el mensaje). */
export function dudosasPresentes(texto: string, dudosas: readonly PalabraDudosa[]): PalabraDudosa[] {
  const presentes = new Set([...texto.matchAll(PALABRA)].map((m) => clave(m[0])));
  return dudosas.filter((d) => presentes.has(clave(d.palabra)));
}

/** Las palabras dudosas que siguen en el texto, tal como están escritas y sin repetir (para enseñarlas). */
export function palabrasMarcadas(texto: string, dudosas: readonly PalabraDudosa[]): string[] {
  return [...new Set(marcarDudosas(texto, dudosas).filter((t) => t.dudosa).map((t) => t.texto))];
}

// ---- Leer respuestas en voz alta ----

/** La preferencia es de este teléfono, no de la cuenta (como en la web, que la guarda en el navegador). */
export function interpretarPreferenciaLectura(valor: string | null): boolean {
  return valor === "1";
}

export function valorPreferenciaLectura(activa: boolean): string {
  return activa ? "1" : "0";
}

/**
 * Formato en que se pide el audio del tutor: Ogg/Opus en Android (y en la web), WAV en iOS, que no reproduce Ogg
 * (ADR 0018). El WAV pesa unas diez veces más.
 */
export type FormatoLectura = "ogg" | "wav";

export function formatoLectura(sistema: string): FormatoLectura {
  return sistema === "ios" ? "wav" : "ogg";
}

/** Una parte del audio de un mensaje y cuántas tiene en total. */
export interface ParteAudio {
  datos: Uint8Array<ArrayBuffer>;
  partes: number;
  formato: FormatoLectura;
}

/** Pide la parte `parte` del audio de un mensaje del tutor (`POST …/audio?parte=N&formato=…`). */
export async function pedirParteAudio(
  api: ClienteApi,
  sesionId: string,
  mensajeId: string,
  parte: number,
  formato: FormatoLectura,
  senal?: AbortSignal,
): Promise<ParteAudio> {
  const respuesta = await api.abrir(
    `/sesiones/${encodeURIComponent(sesionId)}/mensajes/${encodeURIComponent(mensajeId)}/audio?parte=${parte}&formato=${formato}`,
    { metodo: "POST", senal, cabeceras: { Accept: formato === "wav" ? "audio/wav" : "audio/ogg" }, plazoMs: PLAZO_VOZ_MS },
  );
  if (!respuesta.arrayBuffer) {
    throw new ErrorApi({ estado: respuesta.status, codigo: CODIGOS_CLIENTE.respuestaInvalida, mensaje: MENSAJE_SIN_REPRODUCIR });
  }
  const partes = Number(respuesta.headers.get("x-partes"));
  return { datos: new Uint8Array(await respuesta.arrayBuffer()), partes: Number.isInteger(partes) && partes > 0 ? partes : 1, formato };
}

/** Lo mínimo de un reproductor: suena un archivo y avisa al terminar; se puede cortar. */
export interface Sonido {
  /** Se resuelve al terminar (o al cortarlo con `parar`); se rechaza si no se puede reproducir. */
  sonar(uri: string): Promise<void>;
  parar(): void;
}

/** Dónde se deja cada parte mientras suena: un archivo temporal que se borra al terminar. */
export interface ArchivosTemporales {
  crear(parte: ParteAudio): Promise<string>;
  borrar(uri: string): void;
}

export type FaseReproductor = "inactivo" | "cargando" | "sonando";

export interface EstadoReproductor {
  /** El mensaje que se está cargando o leyendo. */
  mensajeId: string | null;
  fase: FaseReproductor;
  error: string | null;
}

export const MENSAJE_SIN_REPRODUCIR = "No se ha podido reproducir el audio. Vuelve a pulsar «Escuchar» en un momento.";

/**
 * Lee mensajes del tutor uno a uno: al pedir otro, el anterior se corta. Cada mensaje se pide por partes (la primera
 * empieza a sonar en cuanto llega y la siguiente se pide mientras suena). Cada archivo se borra al acabar de sonar,
 * también si falla o se corta.
 */
export class ReproductorVoz {
  private estadoActual: EstadoReproductor = { mensajeId: null, fase: "inactivo", error: null };
  private oyentes = new Set<() => void>();
  private turno = 0;
  private cancelar: AbortController | null = null;

  constructor(
    private pedirParte: (mensajeId: string, parte: number, senal: AbortSignal) => Promise<ParteAudio>,
    private sonido: Sonido,
    private archivos: ArchivosTemporales,
  ) {}

  get estado(): EstadoReproductor {
    return this.estadoActual;
  }

  /** Para `useSyncExternalStore`. */
  suscribir = (oyente: () => void): (() => void) => {
    this.oyentes.add(oyente);
    return () => this.oyentes.delete(oyente);
  };

  private fijar(estado: EstadoReproductor): void {
    this.estadoActual = estado;
    for (const oyente of this.oyentes) oyente();
  }

  /** Corta lo que suene o se esté cargando. */
  parar(): void {
    this.turno++;
    this.cancelar?.abort();
    this.cancelar = null;
    this.sonido.parar();
    if (this.estadoActual.fase !== "inactivo" || this.estadoActual.mensajeId !== null) {
      this.fijar({ mensajeId: null, fase: "inactivo", error: null });
    }
  }

  /** Si ese mensaje suena o se carga, lo corta; si no, lo lee. */
  alternar(mensajeId: string): Promise<void> {
    if (this.estadoActual.mensajeId === mensajeId && this.estadoActual.fase !== "inactivo") {
      this.parar();
      return Promise.resolve();
    }
    return this.reproducir(mensajeId);
  }

  async reproducir(mensajeId: string): Promise<void> {
    this.parar();
    const turno = this.turno;
    const cancelar = new AbortController();
    this.cancelar = cancelar;
    const vigente = () => turno === this.turno;
    this.fijar({ mensajeId, fase: "cargando", error: null });
    try {
      let siguiente = this.pedirParte(mensajeId, 0, cancelar.signal);
      for (let parte = 0, total = 1; parte < total; parte++) {
        const audio = await siguiente;
        if (!vigente()) return;
        total = audio.partes;
        // La siguiente se pide ya, mientras suena esta.
        if (parte + 1 < total) {
          siguiente = this.pedirParte(mensajeId, parte + 1, cancelar.signal);
          siguiente.catch(() => undefined);
        }
        const uri = await this.archivos.crear(audio);
        try {
          if (!vigente()) return;
          this.fijar({ mensajeId, fase: "sonando", error: null });
          await this.sonido.sonar(uri);
        } finally {
          this.archivos.borrar(uri);
        }
        if (!vigente()) return;
      }
      this.cancelar = null;
      this.fijar({ mensajeId: null, fase: "inactivo", error: null });
    } catch (error) {
      if (!vigente()) return;
      this.cancelar = null;
      this.fijar({ mensajeId: null, fase: "inactivo", error: error instanceof ErrorApi ? error.mensaje : MENSAJE_SIN_REPRODUCIR });
    }
  }

  /** Quita el aviso de error. */
  limpiarError(): void {
    if (this.estadoActual.error) this.fijar({ ...this.estadoActual, error: null });
  }
}
