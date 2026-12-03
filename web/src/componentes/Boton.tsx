import Link from "next/link";
import { LoaderCircle } from "lucide-react";
import type { ButtonHTMLAttributes, ComponentProps, ReactNode } from "react";

export type VarianteBoton = "primario" | "secundario" | "sutil" | "peligro";
export type TamanoBoton = "normal" | "grande" | "pequeno";

const VARIANTES: Record<VarianteBoton, string> = {
  primario:
    "bg-acento text-sobre-acento hover:bg-acento-tinta shadow-[inset_0_-1px_0_rgb(0_0_0/0.15)] disabled:bg-linea-fuerte disabled:text-tinta-suave",
  secundario:
    "border border-linea-fuerte bg-superficie text-tinta hover:border-tinta-suave hover:bg-hundido disabled:text-tinta-suave",
  sutil: "text-acento-tinta hover:bg-acento-suave disabled:text-tinta-suave",
  peligro: "bg-peligro text-superficie hover:opacity-90 disabled:opacity-60",
};

/** Alturas: 44 px como mínimo para el dedo. El pequeño solo baja a 36 px en pantallas anchas con ratón. */
const TAMANOS: Record<TamanoBoton, string> = {
  pequeno: "min-h-11 gap-1.5 rounded-lg px-3 text-sm sm:pointer-fine:min-h-9",
  normal: "min-h-11 gap-2 rounded-lg px-4 text-base",
  grande: "min-h-13 gap-2.5 rounded-xl px-6 text-lg",
};

export function clasesBoton(variante: VarianteBoton = "primario", tamano: TamanoBoton = "normal"): string {
  return [
    "inline-flex items-center justify-center font-semibold transition-colors select-none",
    "disabled:cursor-not-allowed",
    VARIANTES[variante],
    TAMANOS[tamano],
  ].join(" ");
}

interface PropsBoton extends ButtonHTMLAttributes<HTMLButtonElement> {
  variante?: VarianteBoton;
  tamano?: TamanoBoton;
  /** Muestra un indicador y desactiva el botón; el texto cambia a `textoCargando` si se indica. */
  cargando?: boolean;
  textoCargando?: string;
  icono?: ReactNode;
}

export function Boton({
  variante,
  tamano,
  cargando = false,
  textoCargando,
  icono,
  className = "",
  children,
  disabled,
  type = "button",
  ...resto
}: PropsBoton) {
  return (
    <button
      type={type}
      className={`${clasesBoton(variante, tamano)} ${className}`}
      disabled={disabled || cargando}
      aria-busy={cargando || undefined}
      {...resto}
    >
      {cargando ? <LoaderCircle aria-hidden className="size-[1.1em] animate-spin" /> : icono}
      {cargando && textoCargando ? textoCargando : children}
    </button>
  );
}

interface PropsEnlaceBoton extends ComponentProps<typeof Link> {
  variante?: VarianteBoton;
  tamano?: TamanoBoton;
  icono?: ReactNode;
}

export function EnlaceBoton({ variante, tamano, icono, className = "", children, ...resto }: PropsEnlaceBoton) {
  return (
    <Link className={`${clasesBoton(variante, tamano)} ${className}`} {...resto}>
      {icono}
      {children}
    </Link>
  );
}
