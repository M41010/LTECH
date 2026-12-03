"use client";

import { SendHorizontal } from "lucide-react";
import { forwardRef, useId, useLayoutEffect, useMemo, useRef, type KeyboardEvent, type ReactNode } from "react";
import { AVISO_LONGITUD_MENSAJE, LONGITUD_MAXIMA_MENSAJE } from "@/cliente/chat";
import { marcarDudosas } from "@/cliente/voz";
import type { PalabraDudosa } from "@/lib/tipos";

/**
 * Altura máxima de la caja antes de desplazarse por dentro (unas 8 líneas). En CSS, además, nunca más de un 30 % de
 * la altura visible (`dvh`): con el teclado del móvil abierto, la conversación sigue a la vista.
 */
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
  /**
   * Palabras de un dictado que se entendieron con poca confianza (ADR 0013): se subrayan en la caja mientras sigan en
   * el texto, para que la persona las revise antes de enviar.
   */
  dudosas?: readonly PalabraDudosa[];
  /** Dentro de la caja, antes del botón de enviar (el micrófono). */
  accesorio?: ReactNode;
  /** En la línea de ayuda, a la derecha (el interruptor de leer en voz alta). */
  pie?: ReactNode;
}

export const Redactor = forwardRef<HTMLTextAreaElement, PropsRedactor>(function Redactor(
  { valor, alCambiar, alEnviar, puedeEnviar, ocupado, lang, dudosas = [], accesorio, pie },
  ref,
) {
  const id = useId();
  const interna = useRef<HTMLTextAreaElement | null>(null);
  const fondo = useRef<HTMLDivElement | null>(null);
  const trozos = useMemo(() => marcarDudosas(valor, dudosas), [valor, dudosas]);
  const hayDudosas = trozos.some((t) => t.dudosa);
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
        className={`flex items-end gap-2 rounded-2xl border bg-superficie p-2 shadow-[0_1px_0_rgb(0_0_0/0.03),0_8px_24px_-12px_rgb(0_0_0/0.2)] transition-colors focus-within:border-acento focus-within:ring-1 focus-within:ring-acento ${
          pasado ? "border-peligro" : "border-borde-control"
        }`}
      >
        <div className="relative flex min-w-0 flex-1">
          {/* Las palabras dudosas, marcadas detrás del texto (que es transparente aquí y se ve el de la caja). */}
          {hayDudosas && (
            <div
              ref={fondo}
              aria-hidden
              data-testid="marcas-dudosas"
              className="pointer-events-none absolute inset-0 overflow-hidden px-2.5 py-2.5 text-[1.0625rem] leading-relaxed break-words whitespace-pre-wrap text-transparent"
            >
              {trozos.map((t, i) =>
                t.dudosa ? (
                  <mark
                    key={i}
                    className="rounded-sm bg-aviso-suave text-transparent underline decoration-aviso decoration-wavy decoration-from-font underline-offset-4"
                  >
                    {t.texto}
                  </mark>
                ) : (
                  <span key={i}>{t.texto}</span>
                ),
              )}
              {"​"}
            </div>
          )}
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
            onScroll={(evento) => {
              if (fondo.current) fondo.current.scrollTop = evento.currentTarget.scrollTop;
            }}
            onKeyDown={(evento) => {
              if (!teclaEnvia(evento)) return;
              evento.preventDefault();
              if (puedeEnviar) alEnviar();
            }}
            placeholder={ocupado ? "El tutor está respondiendo…" : "Escribe tu mensaje…"}
            aria-describedby={`${id}-ayuda${cerca ? ` ${id}-contador` : ""}${hayDudosas ? ` ${id}-dudosas` : ""}`}
            aria-invalid={pasado || undefined}
            className="relative max-h-[min(14rem,30dvh)] min-h-11 w-full resize-none bg-transparent px-2.5 py-2.5 text-[1.0625rem] leading-relaxed text-tinta outline-none placeholder:text-tinta-suave"
          />
        </div>
        {accesorio}
        <button
          type="submit"
          disabled={!puedeEnviar}
          aria-label="Enviar"
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl bg-acento text-sobre-acento transition-colors hover:bg-acento-tinta disabled:bg-hundido disabled:text-tinta-suave"
        >
          <SendHorizontal aria-hidden className="size-5" />
        </button>
      </div>
      {hayDudosas && (
        <p id={`${id}-dudosas`} className="px-2 text-sm text-tinta-suave">
          <mark className="rounded-sm bg-aviso-suave px-0.5 text-tinta underline decoration-aviso decoration-wavy underline-offset-4">
            Marcadas
          </mark>
          : puede que no se hayan entendido bien ({[...new Set(trozos.filter((t) => t.dudosa).map((t) => t.texto))].join(", ")}). Revísalas
          antes de enviar.
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-2 text-xs text-tinta-suave">
        <p id={`${id}-ayuda`}>
          <span className="hidden sm:inline">
            <kbd className="font-sans font-semibold">Enter</kbd> envía · <kbd className="font-sans font-semibold">Mayús + Enter</kbd>, nueva línea
          </span>
          <span className="sm:hidden">Enter envía</span>
        </p>
        {pie}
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
