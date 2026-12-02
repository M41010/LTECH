"use client";

import { CloudOff, RotateCcw } from "lucide-react";
import type { ReactNode } from "react";
import { ErrorApi } from "@/cliente/api";
import { Boton } from "./Boton";

/** Bloque gris que ocupa el sitio de lo que está cargando. */
export function Hueco({ className = "" }: { className?: string }) {
  return <div aria-hidden className={`animate-pulse rounded-lg bg-hundido ${className}`} />;
}

/** Zona que está cargando: el lector de pantalla oye «Cargando…» y no los huecos. */
export function Cargando({ etiqueta = "Cargando…", children }: { etiqueta?: string; children: ReactNode }) {
  return (
    <div aria-busy="true">
      <p role="status" className="sr-only">
        {etiqueta}
      </p>
      {children}
    </div>
  );
}

export function mensajeDeError(error: unknown): string {
  if (error instanceof ErrorApi) return error.mensaje;
  return "Ha fallado algo inesperado. Recarga la página y, si sigue, inténtalo más tarde.";
}

/** No se han podido cargar los datos: qué ha pasado y botón para reintentar. */
export function ErrorCarga({
  titulo = "No se ha podido cargar",
  error,
  reintentar,
  children,
}: {
  titulo?: string;
  error: unknown;
  reintentar?: () => void;
  children?: ReactNode;
}) {
  return (
    <div role="alert" className="flex flex-col items-start gap-3 rounded-xl border border-peligro/40 bg-peligro-suave p-5">
      <div className="flex items-center gap-2 font-semibold text-peligro">
        <CloudOff aria-hidden className="size-5" />
        <p>{titulo}</p>
      </div>
      <p className="leading-relaxed">{mensajeDeError(error)}</p>
      {reintentar && (
        <Boton variante="secundario" tamano="pequeno" onClick={reintentar} icono={<RotateCcw aria-hidden className="size-4" />}>
          Reintentar
        </Boton>
      )}
      {children}
    </div>
  );
}

/** Lista o sección sin nada que mostrar todavía. */
export function Vacio({ icono, titulo, children }: { icono?: ReactNode; titulo: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-2 rounded-xl border border-dashed border-linea-fuerte px-5 py-6">
      {icono && <div className="text-tinta-suave">{icono}</div>}
      <p className="font-semibold">{titulo}</p>
      {children && <div className="leading-relaxed text-tinta-suave">{children}</div>}
    </div>
  );
}
