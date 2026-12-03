/**
 * Voz en el chat de la app (ADR 0013 y 0018), con `expo-audio` y `expo-file-system`. La lógica que se puede probar sin
 * teléfono está en `logica/voz.ts`; aquí, solo lo nativo:
 *
 * - **Grabar** (`useGrabadora`): pulsar para empezar y pulsar para parar, como máximo 60 s. Antes de pedir el permiso
 *   del micrófono, la pantalla explica para qué es. La grabación es un M4A en la caché de la app: se lee, se manda a la
 *   API y **se borra** al momento (también si falla o se sale de la pantalla). `expo-audio` no deja grabar en
 *   `cache/voz/` (escribe en su propia carpeta de la caché), así que cada grabación lleva el prefijo `ltech-voz-`
 *   (`logica/temporales.ts`) para poder barrerla si la app se cierra a medias.
 * - **Escuchar** (`useReproductor`): cada parte del audio del tutor se escribe en `cache/voz/`, suena y **se borra**.
 * - **Barrido** (`borrarAudiosTemporales`): vacía `cache/voz/` y borra las grabaciones de la app que queden en la
 *   carpeta del grabador. Al arrancar la app, al abrir y cerrar el chat y al cerrar la sesión.
 * - **Leer respuestas en voz alta** (`usePreferenciaLectura`): una preferencia de este teléfono.
 *
 * En la versión web de la app (solo para desarrollar) no hay voz: se usa la web de LTECH.
 */
import {
  type AudioPlayer,
  AudioQuality,
  createAudioPlayer,
  getRecordingPermissionsAsync,
  IOSOutputFormat,
  type RecordingOptions,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from "expo-audio";
import { Directory, File, Paths } from "expo-file-system";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from "react";
import { Linking, Platform } from "react-native";
import type { Transcripcion } from "@nucleo/tipos";
import { CLAVES, guardar, leer } from "./almacen";
import { type ClienteApi, ErrorApi, esErrorDeSesion } from "./logica/api";
import {
  BITS_POR_SEGUNDO_GRABACION,
  ESTADO_GRABACION_INICIAL,
  estadoPermiso,
  type EstadoPermiso,
  formatoLectura,
  interpretarPreferenciaLectura,
  MAX_SEGUNDOS_GRABACION,
  MENSAJE_FALLO_GRABACION,
  MENSAJE_FALLO_TRANSCRIPCION,
  MENSAJE_GRABACION_CORTA,
  MENSAJE_PERMISO_BLOQUEADO,
  MENSAJE_PERMISO_DENEGADO,
  MENSAJE_SIN_TEXTO,
  MIN_MS_GRABACION,
  type ParteAudio,
  pedirParteAudio,
  reducirGrabacion,
  ReproductorVoz,
  segundosGrabados,
  type Sonido,
  transcribirGrabacion,
  valorPreferenciaLectura,
} from "./logica/voz";
import { carpetaDelGrabador, esGrabacionPropia, EXTENSION_GRABACION, nombreGrabacion } from "./logica/temporales";

/** La voz solo existe en Android e iOS. */
export const VOZ_EN_ESTE_SISTEMA = Platform.OS === "android" || Platform.OS === "ios";

/** M4A con AAC, mono, 64 kbit/s: lo acepta la API como `audio/mp4` (`logica/voz.ts`). */
const OPCIONES_GRABACION: RecordingOptions = {
  extension: EXTENSION_GRABACION,
  sampleRate: 44_100,
  numberOfChannels: 1,
  bitRate: BITS_POR_SEGUNDO_GRABACION,
  android: { outputFormat: "mpeg4", audioEncoder: "aac" },
  ios: { outputFormat: IOSOutputFormat.MPEG4AAC, audioQuality: AudioQuality.HIGH },
  web: { mimeType: "audio/mp4", bitsPerSecond: BITS_POR_SEGUNDO_GRABACION },
};

// ---- Archivos temporales ----

const carpetaVoz = () => new Directory(Paths.cache, "voz");

/** Borra un archivo de audio si sigue ahí. Si el sistema no deja ahora, lo limpia él cuando necesite espacio. */
function borrarArchivo(uri: string | null | undefined): void {
  if (!uri) return;
  try {
    const archivo = new File(uri);
    if (archivo.exists) archivo.delete();
  } catch {
    // Nada más que hacer: está en la caché.
  }
}

/**
 * Borra las grabaciones de la app que queden en la carpeta de `expo-audio` (`<caché>/Audio/` o `<caché>/ExpoAudio/`).
 * Solo las suyas (`logica/temporales.ts`): la carpeta no se vacía entera.
 */
function borrarGrabacionesSueltas(): void {
  const subcarpeta = carpetaDelGrabador(Platform.OS);
  if (!subcarpeta) return;
  try {
    const carpeta = new Directory(Paths.cache, subcarpeta);
    if (!carpeta.exists) return;
    for (const entrada of carpeta.list()) {
      if (entrada instanceof File && esGrabacionPropia(entrada.name)) borrarArchivo(entrada.uri);
    }
  } catch {
    // Igual que arriba.
  }
}

/**
 * Vacía `cache/voz/` y borra las grabaciones sueltas, por si un cierre inesperado de la app (o un fallo a mitad de una
 * grabación) dejó algo: al arrancar la app, al abrir y cerrar el chat y al cerrar la sesión. Al cerrar el chat puede
 * coincidir con la grabadora parándose; da igual, esa grabación se descarta igualmente (`useGrabadora`).
 */
export function borrarAudiosTemporales(): void {
  if (!VOZ_EN_ESTE_SISTEMA) return;
  try {
    const carpeta = carpetaVoz();
    if (carpeta.exists) carpeta.delete();
  } catch {
    // Igual que arriba.
  }
  borrarGrabacionesSueltas();
}

let contadorArchivos = 0;
let contadorGrabaciones = 0;

async function crearArchivoTemporal(parte: ParteAudio): Promise<string> {
  const carpeta = carpetaVoz();
  carpeta.create({ intermediates: true, idempotent: true });
  contadorArchivos += 1;
  const archivo = new File(carpeta, `parte-${Date.now()}-${contadorArchivos}.${parte.formato}`);
  archivo.create({ overwrite: true });
  await archivo.write(parte.datos);
  return archivo.uri;
}

// ---- Grabar ----

/** Lo que tiene que enseñar la pantalla sobre el permiso: nada, la explicación previa o cómo ir a los ajustes. */
export type AvisoPermiso = null | "explicar" | "bloqueado";

/**
 * Grabar con el micrófono y transcribir. `alternar` empieza o para; si aún no hay permiso, primero pide a la pantalla
 * que explique para qué es (`avisoPermiso: "explicar"`), y `pedirPermiso` lanza la pregunta del sistema.
 */
export function useGrabadora(api: ClienteApi, sesionId: string, alTranscribir: (transcripcion: Transcripcion) => void) {
  const grabador = useAudioRecorder(OPCIONES_GRABACION);
  const [estado, despachar] = useReducer(reducirGrabacion, ESTADO_GRABACION_INICIAL);
  const [ahora, setAhora] = useState(() => Date.now());
  const [avisoPermiso, setAvisoPermiso] = useState<AvisoPermiso>(null);
  const fase = useRef(estado.fase);
  const inicio = useRef(0);
  const cancelar = useRef<AbortController | null>(null);
  const montada = useRef(true);
  const alTexto = useRef(alTranscribir);

  useEffect(() => {
    fase.current = estado.fase;
  }, [estado.fase]);
  useEffect(() => {
    alTexto.current = alTranscribir;
  }, [alTranscribir]);

  const fallar = useCallback((mensaje: string) => {
    fase.current = "inactiva";
    despachar({ tipo: "fallo", mensaje });
  }, []);

  const empezarAGrabar = useCallback(async () => {
    fase.current = "pidiendo";
    despachar({ tipo: "pedir" });
    try {
      // En iOS, grabar exige activarlo en la sesión de audio (y suena por el altavoz al volver a desactivarlo).
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      // Las mismas opciones del grabador, con un nombre propio para poder barrerla (`borrarAudiosTemporales`). Las
      // opciones que se pasan aquí sustituyen a las del grabador, no se mezclan: por eso van todas.
      contadorGrabaciones += 1;
      await grabador.prepareToRecordAsync({ ...OPCIONES_GRABACION, fileName: nombreGrabacion(Date.now(), contadorGrabaciones) });
      if (!montada.current || fase.current !== "pidiendo") return;
      grabador.record();
      inicio.current = Date.now();
      setAhora(inicio.current);
      fase.current = "grabando";
      despachar({ tipo: "empezar", ahora: inicio.current });
    } catch {
      await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
      fallar(MENSAJE_FALLO_GRABACION);
    }
  }, [grabador, fallar]);

  /** La persona ha leído la explicación y pulsa «Permitir el micrófono». */
  const pedirPermiso = useCallback(async () => {
    setAvisoPermiso(null);
    try {
      const respuesta = await requestRecordingPermissionsAsync();
      const permiso = estadoPermiso(respuesta);
      if (permiso === "concedido") await empezarAGrabar();
      else if (permiso === "bloqueado") setAvisoPermiso("bloqueado");
      else fallar(MENSAJE_PERMISO_DENEGADO);
    } catch {
      fallar(MENSAJE_FALLO_GRABACION);
    }
  }, [empezarAGrabar, fallar]);

  const empezar = useCallback(async () => {
    if (fase.current !== "inactiva") return;
    despachar({ tipo: "limpiar" });
    let permiso: EstadoPermiso;
    try {
      permiso = estadoPermiso(await getRecordingPermissionsAsync());
    } catch {
      permiso = "pedir";
    }
    if (permiso === "concedido") {
      setAvisoPermiso(null);
      await empezarAGrabar();
    } else {
      setAvisoPermiso(permiso === "bloqueado" ? "bloqueado" : "explicar");
    }
  }, [empezarAGrabar]);

  const parar = useCallback(async () => {
    if (fase.current !== "grabando") return;
    fase.current = "transcribiendo";
    despachar({ tipo: "parar" });
    const duracion = Date.now() - inicio.current;
    let uri: string | null = null;
    try {
      await grabador.stop();
      uri = grabador.uri;
    } catch {
      uri = grabador.uri;
      borrarArchivo(uri);
      fallar(MENSAJE_FALLO_GRABACION);
      return;
    } finally {
      await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
    }
    if (!uri || duracion < MIN_MS_GRABACION) {
      borrarArchivo(uri);
      fallar(MENSAJE_GRABACION_CORTA);
      return;
    }
    const propio = new AbortController();
    cancelar.current = propio;
    try {
      // Se lee a memoria y se borra antes de mandarlo: el audio no se queda en el teléfono.
      let datos: Uint8Array<ArrayBuffer>;
      try {
        datos = await new File(uri).bytes();
      } finally {
        borrarArchivo(uri);
      }
      if (datos.byteLength === 0) {
        fallar(MENSAJE_GRABACION_CORTA);
        return;
      }
      const transcripcion = await transcribirGrabacion(api, sesionId, datos, propio.signal);
      if (!montada.current) return;
      if (!transcripcion.texto.trim()) {
        fallar(MENSAJE_SIN_TEXTO);
        return;
      }
      fase.current = "inactiva";
      despachar({ tipo: "terminar" });
      alTexto.current(transcripcion);
    } catch (error) {
      if (propio.signal.aborted || !montada.current) return;
      // Si la sesión ha caducado, la app ya vuelve a «Entrar».
      if (esErrorDeSesion(error)) return;
      fallar(error instanceof ErrorApi ? error.mensaje : MENSAJE_FALLO_TRANSCRIPCION);
    } finally {
      if (cancelar.current === propio) cancelar.current = null;
    }
  }, [api, sesionId, grabador, fallar]);

  // El contador avanza mientras se graba y, al llegar al máximo, se para sola.
  useEffect(() => {
    if (estado.fase !== "grabando") return;
    const reloj = setInterval(() => setAhora(Date.now()), 250);
    return () => clearInterval(reloj);
  }, [estado.fase]);
  const segundos = segundosGrabados(estado, ahora);
  useEffect(() => {
    if (estado.fase === "grabando" && segundos >= MAX_SEGUNDOS_GRABACION) void parar();
  }, [estado.fase, segundos, parar]);

  // Al salir de la pantalla: se para, se descarta lo grabado y se corta la transcripción.
  useEffect(() => {
    montada.current = true;
    return () => {
      montada.current = false;
      cancelar.current?.abort();
      if (fase.current === "grabando") {
        fase.current = "inactiva";
        // El grabador puede estar ya liberado (`useAudioRecorder` lo suelta al desmontar): cualquier fallo se ignora.
        Promise.resolve()
          .then(() => grabador.stop())
          .catch(() => undefined)
          .finally(() => {
            borrarArchivo(grabador.uri);
            void setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
          });
      }
    };
  }, [grabador]);

  const alternar = useCallback(() => {
    if (fase.current === "grabando") void parar();
    else if (fase.current === "inactiva") void empezar();
  }, [empezar, parar]);

  const limpiarError = useCallback(() => {
    despachar({ tipo: "limpiar" });
    setAvisoPermiso(null);
  }, []);

  return {
    estado,
    segundos,
    alternar,
    avisoPermiso,
    mensajePermisoBloqueado: MENSAJE_PERMISO_BLOQUEADO,
    pedirPermiso,
    abrirAjustes: () => void Linking.openSettings().catch(() => undefined),
    cerrarAvisoPermiso: () => setAvisoPermiso(null),
    limpiarError,
  };
}

// ---- Leer respuestas en voz alta ----

const oyentesLectura = new Set<() => void>();
let lecturaActiva = false;
let lecturaCargada = false;

/** «Leer respuestas en voz alta», guardado en este teléfono. Hasta leerlo, apagado. */
export function usePreferenciaLectura(): [boolean, (activa: boolean) => void] {
  const activa = useSyncExternalStore(
    (oyente) => {
      oyentesLectura.add(oyente);
      return () => oyentesLectura.delete(oyente);
    },
    () => lecturaActiva,
  );
  useEffect(() => {
    if (lecturaCargada) return;
    lecturaCargada = true;
    void leer(CLAVES.lectura).then((valor) => {
      lecturaActiva = interpretarPreferenciaLectura(valor);
      oyentesLectura.forEach((oyente) => oyente());
    });
  }, []);
  const cambiar = useCallback((valor: boolean) => {
    lecturaActiva = valor;
    oyentesLectura.forEach((oyente) => oyente());
    void guardar(CLAVES.lectura, valorPreferenciaLectura(valor)).catch(() => undefined);
  }, []);
  return [activa, cambiar];
}

// ---- Reproductor ----

/** `Sonido` con un reproductor de `expo-audio`, creado la primera vez que suena algo y liberado con `liberar`. */
function sonidoDeExpo(): Sonido & { liberar(): void } {
  let reproductor: AudioPlayer | null = null;
  let terminar: (() => void) | null = null;
  let suscripcion: { remove(): void } | null = null;
  const soltar = () => {
    suscripcion?.remove();
    suscripcion = null;
  };
  return {
    sonar(uri) {
      reproductor ??= createAudioPlayer(null);
      const r = reproductor;
      return new Promise<void>((resolve, reject) => {
        soltar();
        terminar = resolve;
        suscripcion = r.addListener("playbackStatusUpdate", (estado) => {
          if (estado.didJustFinish) {
            soltar();
            terminar = null;
            resolve();
          } else if (estado.error) {
            soltar();
            terminar = null;
            reject(new Error("No se puede reproducir el audio"));
          }
        });
        try {
          r.replace({ uri });
          r.play();
        } catch (error) {
          soltar();
          terminar = null;
          reject(error instanceof Error ? error : new Error("No se puede reproducir el audio"));
        }
      });
    },
    parar() {
      soltar();
      reproductor?.pause();
      terminar?.();
      terminar = null;
    },
    liberar() {
      this.parar();
      reproductor?.remove();
      reproductor = null;
    },
  };
}

/** El reproductor de los mensajes del tutor de una sesión (uno a la vez). Se para y se libera al salir. */
export function useReproductor(api: ClienteApi, sesionId: string) {
  // Uno por cliente de la API y sesión (el cliente solo cambia al entrar o salir).
  const { reproductor, sonido } = useMemo(() => {
    const formato = formatoLectura(Platform.OS);
    const sonidoNuevo = sonidoDeExpo();
    return {
      sonido: sonidoNuevo,
      reproductor: new ReproductorVoz(
        (mensajeId, parte, senal) => pedirParteAudio(api, sesionId, mensajeId, parte, formato, senal),
        sonidoNuevo,
        { crear: crearArchivoTemporal, borrar: borrarArchivo },
      ),
    };
  }, [api, sesionId]);
  const estado = useSyncExternalStore(reproductor.suscribir, () => reproductor.estado);
  useEffect(() => {
    borrarAudiosTemporales();
    return () => {
      reproductor.parar();
      sonido.liberar();
      borrarAudiosTemporales();
    };
  }, [reproductor, sonido]);
  return { estado, reproductor };
}
