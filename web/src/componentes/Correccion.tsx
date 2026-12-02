import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";

/**
 * Lo dicho, tachado, y la corrección. Con `<del>` e `<ins>` y un texto oculto para que el lector de
 * pantalla no dependa del tachado («Dijiste: … Corrección: …»).
 */
export function Correccion({ dicho, correccion }: { dicho: string; correccion: string }) {
  return (
    <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-lg leading-snug">
      <del className="rounded bg-peligro-suave px-1.5 text-peligro decoration-peligro/70 decoration-2">
        <span className="sr-only">Dijiste: </span>
        {dicho}
      </del>
      <ArrowRight aria-hidden className="size-4 shrink-0 self-center text-tinta-suave" />
      <ins className="rounded bg-exito-suave px-1.5 font-semibold text-exito no-underline">
        <span className="sr-only">Corrección: </span>
        {correccion}
      </ins>
    </p>
  );
}

/** Etiqueta pequeña (categoría, gravedad, «nuevo»…). */
export function Etiqueta({
  children,
  tono = "neutro",
}: {
  children: ReactNode;
  tono?: "neutro" | "acento" | "aviso" | "peligro" | "exito";
}) {
  const tonos = {
    neutro: "bg-hundido text-tinta-suave",
    acento: "bg-acento-suave text-acento-tinta",
    aviso: "bg-aviso-suave text-aviso",
    peligro: "bg-peligro-suave text-peligro",
    exito: "bg-exito-suave text-exito",
  } as const;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${tonos[tono]}`}>
      {children}
    </span>
  );
}
