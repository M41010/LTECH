/**
 * Voz en el chat (ADR 0013), sin React para poder probarla: el estado de la grabación, qué formato pedir a
 * `MediaRecorder`, los mensajes de error del micrófono, la transcripción, las palabras dudosas marcadas en el texto,
 * la preferencia «Leer respuestas en voz alta» y el reproductor de los mensajes del tutor (uno a la vez, por partes).
 *
 * El audio va de la memoria del navegador a la API y de ahí al servicio de voz: nada se guarda.
 */
import type { PalabraDudosa, Transcripcion } from "@/lib/tipos";
import { abrirPeticion, ErrorApi, peticion } from "./api";

// ---- Grabación ----

/** Duración máxima de una grabación: al llegar, se para sola y se transcribe. */
export const MAX_SEGUNDOS_GRABACION = 60;
/** Menos que esto no se manda (un toque sin querer al botón). */
export const MIN_MS_GRABACION = 600;

/** Formatos por orden de preferencia: Opus en WebM (Chrome, Edge, Firefox), en Ogg (Firefox) o MP4 (Safari). */
export const TIPOS_GRABACION = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4", "audio/webm"] as const;

/** El primer formato que admite el navegador; `""` si ninguno (que `MediaRecorder` elija el suyo). */
export function elegirTipoGrabacion(admite: (tipo: string) => boolean): string {
  return TIPOS_GRABACION.find((t) => admite(t)) ?? "";
}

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

/** Mensaje claro para cada fallo al abrir el micrófono (`getUserMedia`) o al grabar. */
export function mensajeErrorMicrofono(error: unknown): string {
  const nombre = (error as { name?: unknown } | null)?.name;
  switch (nombre) {
    case "NotAllowedError":
    case "SecurityError":
      return "No hay permiso para usar el micrófono. Permítelo en el candado de la barra de direcciones (o en los ajustes del navegador) y vuelve a pulsar el micrófono.";
    case "NotFoundError":
    case "OverconstrainedError":
      return "No se encuentra ningún micrófono. Conecta uno y vuelve a intentarlo.";
    case "NotReadableError":
    case "AbortError":
      return "El micrófono está ocupado o no responde (quizá lo usa otra aplicación). Ciérrala y vuelve a intentarlo.";
    case "SinSoporte":
      return "Este navegador no deja grabar aquí. Usa uno reciente (Chrome, Edge, Firefox o Safari) y abre LTECH desde localhost o con HTTPS.";
    default:
      return "No se ha podido grabar. Vuelve a intentarlo; si sigue pasando, recarga la página.";
  }
}

/** Manda la grabación a la API y devuelve el texto con sus palabras dudosas. */
export function transcribirGrabacion(sesionId: string, audio: Blob, senal?: AbortSignal): Promise<Transcripcion> {
  return peticion<Transcripcion>(`/sesiones/${encodeURIComponent(sesionId)}/transcripcion`, {
    metodo: "POST",
    cuerpoBinario: audio,
    senal,
  });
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

// ---- Leer respuestas en voz alta ----

export const CLAVE_LECTURA = "ltech.leerEnVozAlta";

/** La preferencia guardada en este navegador; `false` si no se puede leer (modo privado, almacenamiento bloqueado). */
export function leerPreferenciaLectura(almacen: Pick<Storage, "getItem"> | undefined = globalThis.localStorage): boolean {
  try {
    return almacen?.getItem(CLAVE_LECTURA) === "1";
  } catch {
    return false;
  }
}

export function guardarPreferenciaLectura(activa: boolean, almacen: Pick<Storage, "setItem"> | undefined = globalThis.localStorage): void {
  try {
    almacen?.setItem(CLAVE_LECTURA, activa ? "1" : "0");
  } catch {
    // Sin almacenamiento, la preferencia dura lo que la página.
  }
}

// ---- Reproductor ----

/** Una parte del audio de un mensaje y cuántas tiene en total. */
export interface ParteAudio {
  audio: Blob;
  partes: number;
}

/** Pide la parte `parte` del audio de un mensaje del tutor (`POST …/audio?parte=N`). */
export async function pedirParteAudio(sesionId: string, mensajeId: string, parte: number, senal?: AbortSignal): Promise<ParteAudio> {
  const respuesta = await abrirPeticion(
    `/sesiones/${encodeURIComponent(sesionId)}/mensajes/${encodeURIComponent(mensajeId)}/audio?parte=${parte}`,
    { metodo: "POST", senal, cabeceras: { Accept: "audio/ogg" } },
  );
  const partes = Number(respuesta.headers.get("X-Partes"));
  return { audio: await respuesta.blob(), partes: Number.isInteger(partes) && partes > 0 ? partes : 1 };
}

/** Lo mínimo de un `<audio>`: suena una URL y avisa al terminar; se puede cortar. */
export interface Sonido {
  /** Se resuelve al terminar (o al cortarlo con `parar`); se rechaza si no se puede reproducir. */
  sonar(url: string): Promise<void>;
  parar(): void;
}

export type FaseReproductor = "inactivo" | "cargando" | "sonando";

export interface EstadoReproductor {
  /** El mensaje que se está cargando o leyendo. */
  mensajeId: string | null;
  fase: FaseReproductor;
  error: string | null;
}

export const MENSAJE_SIN_REPRODUCIR =
  "El navegador no ha dejado reproducir el audio. Pulsa «Escuchar» en el mensaje para oírlo.";

/**
 * Lee mensajes del tutor uno a uno: al pedir otro, el anterior se corta. Cada mensaje se pide por partes (la primera
 * empieza a sonar en cuanto llega y la siguiente se pide mientras suena). Las URL de los audios se revocan al terminar.
 */
export class ReproductorVoz {
  private estadoActual: EstadoReproductor = { mensajeId: null, fase: "inactivo", error: null };
  private oyentes = new Set<() => void>();
  private turno = 0;
  private cancelar: AbortController | null = null;

  constructor(
    private pedirParte: (mensajeId: string, parte: number, senal: AbortSignal) => Promise<ParteAudio>,
    private sonido: Sonido,
    private urls: { crear: (b: Blob) => string; revocar: (u: string) => void } = {
      crear: (b) => URL.createObjectURL(b),
      revocar: (u) => URL.revokeObjectURL(u),
    },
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
        const { audio, partes } = await siguiente;
        if (!vigente()) return;
        total = partes;
        // La siguiente se pide ya, mientras suena esta.
        if (parte + 1 < total) {
          siguiente = this.pedirParte(mensajeId, parte + 1, cancelar.signal);
          siguiente.catch(() => undefined);
        }
        const url = this.urls.crear(audio);
        this.fijar({ mensajeId, fase: "sonando", error: null });
        try {
          await this.sonido.sonar(url);
        } finally {
          this.urls.revocar(url);
        }
        if (!vigente()) return;
      }
      this.fijar({ mensajeId: null, fase: "inactivo", error: null });
    } catch (error) {
      if (!vigente()) return;
      this.cancelar = null;
      const mensaje =
        error instanceof ErrorApi
          ? error.mensaje
          : (error as { name?: unknown } | null)?.name === "NotAllowedError"
            ? MENSAJE_SIN_REPRODUCIR
            : "No se ha podido reproducir el audio. Vuelve a intentarlo en un momento.";
      this.fijar({ mensajeId: null, fase: "inactivo", error: mensaje });
    }
  }

  /** Quita el aviso de error. */
  limpiarError(): void {
    if (this.estadoActual.error) this.fijar({ ...this.estadoActual, error: null });
  }
}

/** `Sonido` con un `<audio>` del navegador, creado la primera vez que suena algo. */
export function sonidoDelNavegador(): Sonido {
  let audio: HTMLAudioElement | null = null;
  let terminar: (() => void) | null = null;
  return {
    sonar(url) {
      audio ??= new Audio();
      const elemento = audio;
      return new Promise<void>((resolve, reject) => {
        terminar = resolve;
        elemento.onended = () => resolve();
        elemento.onerror = () => reject(new Error("No se puede reproducir el audio"));
        elemento.src = url;
        elemento.play().catch(reject);
      });
    },
    parar() {
      if (audio) {
        audio.pause();
        audio.removeAttribute("src");
      }
      terminar?.();
      terminar = null;
    },
  };
}
