"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

interface PropsDialogo {
  abierto: boolean;
  /** Al pulsar Esc o «Cancelar». Si no se indica, el diálogo no se puede cerrar desde dentro (espera). */
  alCerrar?: () => void;
  titulo: string;
  descripcion?: ReactNode;
  children?: ReactNode;
  /** `alertdialog` para confirmar algo que no tiene vuelta atrás. */
  rol?: "dialog" | "alertdialog";
}

/**
 * Diálogo modal propio sobre `<dialog>` del navegador: atrapa el foco, Esc cierra, el resto de la página
 * queda inerte y al cerrar el foco vuelve a donde estaba. Nada de `window.confirm`.
 */
export function Dialogo({ abierto, alCerrar, titulo, descripcion, children, rol = "dialog" }: PropsDialogo) {
  const ref = useRef<HTMLDialogElement>(null);
  const idTitulo = useId();
  const idDescripcion = useId();

  useEffect(() => {
    const dialogo = ref.current;
    if (!dialogo) return;
    if (abierto && !dialogo.open) {
      // jsdom no implementa showModal: en las pruebas basta con el atributo.
      if (typeof dialogo.showModal === "function") dialogo.showModal();
      else dialogo.setAttribute("open", "");
    } else if (!abierto && dialogo.open) {
      if (typeof dialogo.close === "function") dialogo.close();
      else dialogo.removeAttribute("open");
    }
  }, [abierto]);

  return (
    <dialog
      ref={ref}
      role={rol}
      aria-labelledby={idTitulo}
      aria-describedby={descripcion ? idDescripcion : undefined}
      onCancel={(evento) => {
        // Esc: se cierra solo si se puede; el estado lo lleva quien abre el diálogo.
        evento.preventDefault();
        alCerrar?.();
      }}
      className="dialogo m-auto w-[min(32rem,calc(100vw-2rem))] rounded-2xl border border-linea bg-superficie p-0 text-tinta shadow-2xl"
    >
      {abierto && (
        <div className="flex flex-col gap-4 p-6 sm:p-7">
          <h2 id={idTitulo} className="titulo text-2xl">
            {titulo}
          </h2>
          {descripcion && (
            <div id={idDescripcion} className="leading-relaxed text-tinta-suave">
              {descripcion}
            </div>
          )}
          {children}
        </div>
      )}
    </dialog>
  );
}

/** Fila de botones al pie de un diálogo: en móvil, apilados con la acción principal arriba. */
export function AccionesDialogo({ children }: { children: ReactNode }) {
  return <div className="mt-2 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">{children}</div>;
}
