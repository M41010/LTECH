"use client";

import { useCallback, useEffect, useReducer, useRef, useState, useSyncExternalStore } from "react";
import { ErrorApi } from "@/cliente/api";
import {
  ESTADO_GRABACION_INICIAL,
  elegirTipoGrabacion,
  guardarPreferenciaLectura,
  leerPreferenciaLectura,
  MAX_SEGUNDOS_GRABACION,
  MIN_MS_GRABACION,
  mensajeErrorMicrofono,
  pedirParteAudio,
  reducirGrabacion,
  ReproductorVoz,
  segundosGrabados,
  sonidoDelNavegador,
  transcribirGrabacion,
} from "@/cliente/voz";
import type { Transcripcion } from "@/lib/tipos";
import { useComprobarSesion } from "../Proveedores";

const MENSAJE_CORTA = "La grabación ha sido demasiado corta. Pulsa el micrófono, habla y vuelve a pulsarlo para terminar.";
const MENSAJE_SIN_TEXTO = "No se ha entendido nada en la grabación. Habla cerca del micrófono y vuelve a intentarlo.";

/**
 * Grabar con el micrófono y transcribir (ADR 0013). Pulsar para empezar y pulsar para parar (con ratón, dedo o
 * teclado: es un botón). Se para sola al llegar a `MAX_SEGUNDOS_GRABACION`. El micrófono se suelta en cuanto se para,
 * y nada se guarda: la grabación va a la API y el texto vuelve para que la persona lo revise.
 */
export function useGrabadora(sesionId: string, alTranscribir: (transcripcion: Transcripcion) => void) {
  const [estado, despachar] = useReducer(reducirGrabacion, ESTADO_GRABACION_INICIAL);
  const [ahora, setAhora] = useState(() => Date.now());
  const comprobarSesion = useComprobarSesion();
  const grabador = useRef<MediaRecorder | null>(null);
  const flujo = useRef<MediaStream | null>(null);
  const cancelar = useRef<AbortController | null>(null);
  const descartar = useRef(false);
  const fase = useRef(estado.fase);
  const alTexto = useRef(alTranscribir);

  useEffect(() => {
    fase.current = estado.fase;
  }, [estado.fase]);
  useEffect(() => {
    alTexto.current = alTranscribir;
  }, [alTranscribir]);

  const soltarMicrofono = useCallback(() => {
    flujo.current?.getTracks().forEach((pista) => pista.stop());
    flujo.current = null;
  }, []);

  const transcribir = useCallback(
    async (audio: Blob, duracionMs: number) => {
      if (duracionMs < MIN_MS_GRABACION || audio.size === 0) {
        despachar({ tipo: "fallo", mensaje: MENSAJE_CORTA });
        return;
      }
      const propio = new AbortController();
      cancelar.current = propio;
      try {
        const transcripcion = await transcribirGrabacion(sesionId, audio, propio.signal);
        if (!transcripcion.texto.trim()) {
          despachar({ tipo: "fallo", mensaje: MENSAJE_SIN_TEXTO });
          return;
        }
        despachar({ tipo: "terminar" });
        alTexto.current(transcripcion);
      } catch (error) {
        if (propio.signal.aborted) return;
        if (comprobarSesion(error)) return;
        despachar({
          tipo: "fallo",
          mensaje: error instanceof ErrorApi ? error.mensaje : "No se ha podido transcribir la grabación. Vuelve a intentarlo.",
        });
      }
    },
    [sesionId, comprobarSesion],
  );

  const empezar = useCallback(async () => {
    if (fase.current !== "inactiva") return;
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      despachar({ tipo: "fallo", mensaje: mensajeErrorMicrofono({ name: "SinSoporte" }) });
      return;
    }
    fase.current = "pidiendo";
    despachar({ tipo: "pedir" });
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
      if (fase.current !== "pidiendo") {
        // Se ha salido de la página mientras se pedía el permiso.
        stream.getTracks().forEach((pista) => pista.stop());
        return;
      }
      flujo.current = stream;
      const tipo = elegirTipoGrabacion((t) => MediaRecorder.isTypeSupported(t));
      const grabadorNuevo = new MediaRecorder(stream, { ...(tipo ? { mimeType: tipo } : {}), audioBitsPerSecond: 32_000 });
      const trozos: Blob[] = [];
      const inicio = Date.now();
      grabadorNuevo.ondataavailable = (evento) => {
        if (evento.data.size > 0) trozos.push(evento.data);
      };
      grabadorNuevo.onstop = () => {
        soltarMicrofono();
        grabador.current = null;
        if (descartar.current) {
          descartar.current = false;
          return;
        }
        const audio = new Blob(trozos, { type: grabadorNuevo.mimeType || tipo || "audio/webm" });
        void transcribir(audio, Date.now() - inicio);
      };
      grabadorNuevo.onerror = () => {
        descartar.current = true;
        soltarMicrofono();
        despachar({ tipo: "fallo", mensaje: mensajeErrorMicrofono(null) });
      };
      grabadorNuevo.start(1000);
      grabador.current = grabadorNuevo;
      setAhora(inicio);
      despachar({ tipo: "empezar", ahora: inicio });
    } catch (error) {
      soltarMicrofono();
      despachar({ tipo: "fallo", mensaje: mensajeErrorMicrofono(error) });
    }
  }, [soltarMicrofono, transcribir]);

  const parar = useCallback(() => {
    if (fase.current !== "grabando") return;
    fase.current = "transcribiendo";
    despachar({ tipo: "parar" });
    grabador.current?.stop();
  }, []);

  // El contador avanza mientras se graba y, al llegar al máximo, se para sola.
  useEffect(() => {
    if (estado.fase !== "grabando") return;
    const reloj = setInterval(() => setAhora(Date.now()), 250);
    return () => clearInterval(reloj);
  }, [estado.fase]);
  const segundos = segundosGrabados(estado, ahora);
  useEffect(() => {
    if (estado.fase === "grabando" && segundos >= MAX_SEGUNDOS_GRABACION) parar();
  }, [estado.fase, segundos, parar]);

  // Al salir de la página: se descarta lo grabado, se suelta el micrófono y se corta la transcripción.
  useEffect(
    () => () => {
      fase.current = "inactiva";
      descartar.current = true;
      if (grabador.current?.state === "recording") grabador.current.stop();
      soltarMicrofono();
      cancelar.current?.abort();
    },
    [soltarMicrofono],
  );

  const alternar = useCallback(() => {
    if (fase.current === "grabando") parar();
    else if (fase.current === "inactiva") void empezar();
  }, [empezar, parar]);

  const limpiarError = useCallback(() => despachar({ tipo: "limpiar" }), []);

  return { estado, segundos, alternar, limpiarError };
}

const oyentesLectura = new Set<() => void>();
const suscribirLectura = (oyente: () => void) => {
  oyentesLectura.add(oyente);
  return () => oyentesLectura.delete(oyente);
};

/**
 * «Leer respuestas en voz alta», guardado en este navegador (`localStorage`). Al pintar en el servidor, apagado; si el
 * almacenamiento está bloqueado, no se recuerda.
 */
export function usePreferenciaLectura(): [boolean, (activa: boolean) => void] {
  const activa = useSyncExternalStore(suscribirLectura, () => leerPreferenciaLectura(), () => false);
  const cambiar = useCallback((valor: boolean) => {
    guardarPreferenciaLectura(valor);
    oyentesLectura.forEach((oyente) => oyente());
  }, []);
  return [activa, cambiar];
}

/** El reproductor de los mensajes del tutor de una sesión (uno a la vez). Se para al salir de la página. */
export function useReproductor(sesionId: string) {
  const [reproductor] = useState(
    () => new ReproductorVoz((mensajeId, parte, senal) => pedirParteAudio(sesionId, mensajeId, parte, senal), sonidoDelNavegador()),
  );
  const estado = useSyncExternalStore(reproductor.suscribir, () => reproductor.estado, () => reproductor.estado);
  useEffect(() => () => reproductor.parar(), [reproductor]);
  return { estado, reproductor };
}
