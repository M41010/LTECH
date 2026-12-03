"use client";

import { CircleAlert, Eye, EyeOff } from "lucide-react";
import { forwardRef, useId, useState, type InputHTMLAttributes, type ReactNode } from "react";

interface PropsCampo extends Omit<InputHTMLAttributes<HTMLInputElement>, "id"> {
  etiqueta: string;
  /** Ayuda bajo el campo (siempre visible). */
  ayuda?: ReactNode;
  /** Error del campo: se anuncia y queda enlazado con `aria-describedby`. */
  error?: string;
  /** Contraseña con botón para ver lo escrito. */
  contrasena?: boolean;
}

/**
 * Campo de formulario accesible: etiqueta visible, ayuda y error enlazados con el `input`, y
 * `aria-invalid` cuando hay error.
 */
export const Campo = forwardRef<HTMLInputElement, PropsCampo>(function Campo(
  { etiqueta, ayuda, error, contrasena = false, className = "", type, ...resto },
  ref,
) {
  const id = useId();
  const idAyuda = `${id}-ayuda`;
  const idError = `${id}-error`;
  const [visible, setVisible] = useState(false);
  const descripcion = [error ? idError : null, ayuda ? idAyuda : null].filter(Boolean).join(" ") || undefined;

  return (
    <div className={`flex flex-col gap-1.5 ${className}`}>
      <label htmlFor={id} className="font-semibold">
        {etiqueta}
      </label>
      <div className="relative">
        <input
          ref={ref}
          id={id}
          type={contrasena ? (visible ? "text" : "password") : type}
          aria-invalid={error ? true : undefined}
          aria-describedby={descripcion}
          className={[
            "min-h-12 w-full rounded-lg border bg-superficie px-3.5 text-base text-tinta transition-colors",
            "placeholder:text-tinta-suave focus-visible:outline-2",
            error ? "border-peligro" : "border-borde-control hover:border-tinta-suave",
            contrasena ? "pr-12" : "",
          ].join(" ")}
          {...resto}
        />
        {contrasena && (
          <button
            type="button"
            onClick={() => setVisible((v) => !v)}
            aria-pressed={visible}
            aria-label={visible ? "Ocultar la contraseña" : "Mostrar la contraseña"}
            className="absolute inset-y-px right-px inline-flex w-12 items-center justify-center rounded-md text-tinta-suave hover:bg-hundido hover:text-tinta"
          >
            {visible ? <EyeOff aria-hidden className="size-5" /> : <Eye aria-hidden className="size-5" />}
          </button>
        )}
      </div>
      {error && (
        <p id={idError} className="flex items-start gap-1.5 text-sm font-semibold text-peligro">
          <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>{error}</span>
        </p>
      )}
      {ayuda && (
        <div id={idAyuda} className="text-sm text-tinta-suave">
          {ayuda}
        </div>
      )}
    </div>
  );
});
