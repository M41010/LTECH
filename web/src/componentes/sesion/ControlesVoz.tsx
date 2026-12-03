"use client";

import { LoaderCircle, Mic, Square, Volume2 } from "lucide-react";
import { useId } from "react";
import { type EstadoGrabacion, formatoDuracion, MAX_SEGUNDOS_GRABACION, type EstadoReproductor } from "@/cliente/voz";

/**
 * El micrófono del chat (ADR 0013): un botón que alterna grabar y parar. Mientras graba, se pone rojo y enseña el
 * tiempo; mientras transcribe, un indicador. Es un botón normal: funciona con ratón, dedo, Enter y espacio.
 */
export function BotonMicrofono({
  estado,
  segundos,
  alPulsar,
  desactivado = false,
}: {
  estado: EstadoGrabacion;
  segundos: number;
  alPulsar: () => void;
  desactivado?: boolean;
}) {
  const { fase } = estado;
  const grabando = fase === "grabando";
  const ocupado = fase === "pidiendo" || fase === "transcribiendo";
  const etiqueta = grabando
    ? `Parar y transcribir (llevas ${formatoDuracion(segundos)} de ${formatoDuracion(MAX_SEGUNDOS_GRABACION)})`
    : fase === "transcribiendo"
      ? "Transcribiendo lo que has dicho…"
      : fase === "pidiendo"
        ? "Esperando el permiso del micrófono…"
        : "Dictar por voz";
  return (
    <div className="flex shrink-0 items-center gap-2">
      {grabando && (
        <span className="flex items-center gap-1.5 text-sm font-semibold text-peligro tabular-nums" aria-hidden>
          <span className="punto-escribiendo size-2.5 rounded-full bg-peligro" />
          {formatoDuracion(segundos)}
          <span className="hidden font-normal text-tinta-suave sm:inline">/ {formatoDuracion(MAX_SEGUNDOS_GRABACION)}</span>
        </span>
      )}
      <button
        type="button"
        onClick={alPulsar}
        disabled={desactivado || ocupado}
        aria-label={etiqueta}
        aria-pressed={grabando}
        title={grabando ? "Parar y transcribir" : "Dictar por voz"}
        className={`inline-flex size-11 items-center justify-center rounded-xl border transition-colors disabled:cursor-not-allowed ${
          grabando
            ? "border-peligro bg-peligro text-superficie hover:opacity-90"
            : "border-linea-fuerte bg-superficie text-tinta hover:bg-hundido disabled:text-tinta-suave"
        }`}
      >
        {ocupado ? (
          <LoaderCircle aria-hidden className="size-5 animate-spin" />
        ) : grabando ? (
          <Square aria-hidden className="size-4 fill-current" />
        ) : (
          <Mic aria-hidden className="size-5" />
        )}
      </button>
    </div>
  );
}

/** «Escuchar» bajo cada mensaje del tutor: carga, suena o se para. Uno a la vez (lo decide el reproductor). */
export function BotonEscuchar({ mensajeId, estado, alPulsar }: { mensajeId: string; estado: EstadoReproductor; alPulsar: (id: string) => void }) {
  const propio = estado.mensajeId === mensajeId;
  const cargando = propio && estado.fase === "cargando";
  const sonando = propio && estado.fase === "sonando";
  return (
    <button
      type="button"
      onClick={() => alPulsar(mensajeId)}
      aria-pressed={sonando || cargando}
      aria-busy={cargando || undefined}
      className="inline-flex min-h-11 items-center gap-1.5 self-start rounded-lg px-2.5 sm:pointer-fine:min-h-9 text-sm font-semibold text-acento-tinta transition-colors hover:bg-acento-suave"
    >
      {cargando ? (
        <LoaderCircle aria-hidden className="size-4 animate-spin" />
      ) : sonando ? (
        <Square aria-hidden className="size-3.5 fill-current" />
      ) : (
        <Volume2 aria-hidden className="size-4" />
      )}
      {cargando ? "Cargando el audio…" : sonando ? "Parar" : "Escuchar"}
    </button>
  );
}

/** «Leer respuestas en voz alta»: un interruptor (casilla con rol de interruptor) que recuerda este navegador. */
export function InterruptorLectura({ activo, alCambiar }: { activo: boolean; alCambiar: (activo: boolean) => void }) {
  const id = useId();
  return (
    <label htmlFor={id} className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-xs text-tinta-suave select-none sm:pointer-fine:min-h-0">
      <input
        id={id}
        type="checkbox"
        role="switch"
        checked={activo}
        onChange={(evento) => alCambiar(evento.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden
        className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full bg-borde-control transition-colors peer-checked:bg-acento peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-acento after:absolute after:left-0.5 after:size-4 after:rounded-full after:bg-superficie after:shadow after:transition-transform peer-checked:after:translate-x-4"
      />
      Leer respuestas en voz alta
    </label>
  );
}
