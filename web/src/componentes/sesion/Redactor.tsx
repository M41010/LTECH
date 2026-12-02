"use client";

import { SendHorizontal } from "lucide-react";
import { forwardRef, useId, useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { AVISO_LONGITUD_MENSAJE, LONGITUD_MAXIMA_MENSAJE } from "@/cliente/chat";

/** Altura máxima de la caja antes de desplazarse por dentro (unas 8 líneas). */
const ALTURA_MAXIMA_PX = 224;

/**
 * Decide qué hace una tecla en la caja: Enter envía; Mayús+Enter (o mientras se compone un carácter con
 * un método de entrada, como los acentos muertos) hace salto de línea.
 */
export function teclaEnvia(evento: Pick<KeyboardEvent, "key" | "shiftKey" | "nativeEvent">): boolean {
  const componiendo = (evento.nativeEvent as { isComposing?: boolean }).isComposing === true;
  return evento.key === "Enter" && !evento.shiftKey && !componiendo;
}

interface PropsRedactor {
  valor: string;
  alCambiar: (valor: string) => void;
  alEnviar: () => void;
  /** Se puede enviar ahora (no hay otro turno en marcha y el texto vale). */
  puedeEnviar: boolean;
  /** El tutor está respondiendo: se puede seguir escribiendo, pero no enviar. */
  ocupado: boolean;
  lang: string;
}

export const Redactor = forwardRef<HTMLTextAreaElement, PropsRedactor>(function Redactor(
  { valor, alCambiar, alEnviar, puedeEnviar, ocupado, lang },
  ref,
) {
  const id = useId();
  const interna = useRef<HTMLTextAreaElement | null>(null);
  const longitud = valor.length;
  const pasado = longitud > LONGITUD_MAXIMA_MENSAJE;
  const cerca = longitud >= AVISO_LONGITUD_MENSAJE;

  // La caja crece con el texto hasta un máximo.
  useLayoutEffect(() => {
    const caja = interna.current;
    if (!caja) return;
    caja.style.height = "auto";
    caja.style.height = `${Math.min(caja.scrollHeight, ALTURA_MAXIMA_PX)}px`;
  }, [valor]);

  return (
    <form
      onSubmit={(evento) => {
        evento.preventDefault();
        if (puedeEnviar) alEnviar();
      }}
      className="flex flex-col gap-1.5"
    >
      <label htmlFor={id} className="sr-only">
        Tu mensaje
      </label>
      <div
        className={`flex items-end gap-2 rounded-2xl border bg-superficie p-2 shadow-[0_1px_0_rgb(0_0_0/0.03),0_8px_24px_-12px_rgb(0_0_0/0.2)] transition-colors focus-within:border-acento ${
          pasado ? "border-peligro" : "border-linea-fuerte"
        }`}
      >
        <textarea
          id={id}
          ref={(nodo) => {
            interna.current = nodo;
            if (typeof ref === "function") ref(nodo);
            else if (ref) ref.current = nodo;
          }}
          lang={lang}
          rows={1}
          autoFocus
          value={valor}
          onChange={(evento) => alCambiar(evento.target.value)}
          onKeyDown={(evento) => {
            if (!teclaEnvia(evento)) return;
            evento.preventDefault();
            if (puedeEnviar) alEnviar();
          }}
          placeholder={ocupado ? "El tutor está respondiendo…" : "Escribe tu mensaje…"}
          aria-describedby={`${id}-ayuda${cerca ? ` ${id}-contador` : ""}`}
          aria-invalid={pasado || undefined}
          className="max-h-56 min-h-11 flex-1 resize-none bg-transparent px-2.5 py-2.5 text-[1.0625rem] leading-relaxed text-tinta outline-none placeholder:text-tinta-suave"
        />
        <button
          type="submit"
          disabled={!puedeEnviar}
          aria-label="Enviar"
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl bg-acento text-sobre-acento transition-colors hover:bg-acento-tinta disabled:bg-hundido disabled:text-tinta-suave"
        >
          <SendHorizontal aria-hidden className="size-5" />
        </button>
      </div>
      <div className="flex items-center justify-between gap-3 px-2 text-xs text-tinta-suave">
        <p id={`${id}-ayuda`}>
          <span className="hidden sm:inline">
            <kbd className="font-sans font-semibold">Enter</kbd> envía · <kbd className="font-sans font-semibold">Mayús + Enter</kbd>, nueva línea
          </span>
          <span className="sm:hidden">Enter envía</span>
        </p>
        {cerca && (
          <p id={`${id}-contador`} className={`tabular-nums ${pasado ? "font-bold text-peligro" : ""}`}>
            {pasado
              ? `Sobran ${longitud - LONGITUD_MAXIMA_MENSAJE} caracteres (máximo ${LONGITUD_MAXIMA_MENSAJE})`
              : `${longitud} / ${LONGITUD_MAXIMA_MENSAJE}`}
          </p>
        )}
      </div>
    </form>
  );
});
