import { ArrowDown, ArrowRight, ArrowUp, Minus } from "lucide-react";
import { NOMBRES_DESTREZA } from "@/lib/mcer";
import { NOMBRES_CAMBIO } from "@/lib/reevaluacion";
import type { CambioDestreza, CambioNivel, ComparacionEvaluacion } from "@/lib/tipos";

/** Flecha y color de cada cambio. El texto va siempre al lado: el color nunca es lo único que lo dice. */
const ESTILO: Record<CambioNivel, { Icono: typeof ArrowUp; clase: string }> = {
  sube: { Icono: ArrowUp, clase: "text-exito" },
  igual: { Icono: ArrowRight, clase: "text-tinta-suave" },
  baja: { Icono: ArrowDown, clase: "text-aviso" },
  no_evaluada: { Icono: Minus, clase: "text-tinta-suave" },
  sin_datos: { Icono: Minus, clase: "text-tinta-suave" },
};

function Cambio({ cambio }: { cambio: CambioNivel }) {
  const { Icono, clase } = ESTILO[cambio];
  return (
    <span className={`inline-flex items-center gap-1 text-sm font-semibold whitespace-nowrap ${clase}`}>
      <Icono aria-hidden className="size-4" />
      {NOMBRES_CAMBIO[cambio]}
    </span>
  );
}

function Niveles({ antes, ahora }: Pick<CambioDestreza, "antes" | "ahora">) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <span className="cifra text-lg text-tinta-suave">{antes ?? "—"}</span>
      <ArrowRight aria-hidden className="size-4 text-tinta-suave" />
      <span className="sr-only">ahora</span>
      <span className="cifra text-lg">{ahora ?? "—"}</span>
    </span>
  );
}

/**
 * Antes → ahora por destreza y en el nivel global, con flecha y palabra (sube, se mantiene, baja). Una tabla: se lee
 * bien con lector de pantalla. Las destrezas que no tienen nivel ni antes ni ahora (las orales sin voz) no salen.
 */
export function TablaComparacion({ comparacion }: { comparacion: Pick<ComparacionEvaluacion, "destrezas" | "global"> }) {
  const filas = comparacion.destrezas.filter((d) => d.antes !== null || d.ahora !== null);
  // En un móvil estrecho, la tabla se desplaza dentro de su caja en vez de ensanchar la página.
  return (
    <div role="region" aria-label="Nivel por destreza, antes y ahora" tabIndex={0} className="overflow-x-auto rounded-lg">
      <table className="w-full border-collapse text-left">
        <caption className="sr-only">Nivel por destreza: antes, ahora y cómo ha cambiado</caption>
        <thead className="sr-only">
          <tr>
            <th scope="col">Destreza</th>
            <th scope="col">Antes y ahora</th>
            <th scope="col">Cambio</th>
          </tr>
        </thead>
        <tbody>
          {filas.map((d) => (
            <tr key={d.destreza} className="border-b border-linea last:border-b-0">
              <th scope="row" className="py-2.5 pr-4 text-sm font-normal">
                {NOMBRES_DESTREZA[d.destreza]}
              </th>
              <td className="py-2.5 pr-4">
                <Niveles antes={d.antes} ahora={d.ahora} />
              </td>
              <td className="py-2.5 text-right">
                <Cambio cambio={d.cambio} />
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t-2 border-linea-fuerte">
            <th scope="row" className="pt-3 pr-4 text-sm font-semibold">
              Nivel global
            </th>
            <td className="pt-3 pr-4">
              <Niveles antes={comparacion.global.antes} ahora={comparacion.global.ahora} />
            </td>
            <td className="pt-3 text-right">
              <Cambio cambio={comparacion.global.cambio} />
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
