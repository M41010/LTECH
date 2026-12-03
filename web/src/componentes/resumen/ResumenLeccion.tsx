import { ArrowRight, CircleCheck, RotateCcw } from "lucide-react";
import Link from "next/link";
import { RUTAS } from "@/cliente/navegacion";
import type { ResultadoLeccion } from "@/lib/tipos";
import { Enfasis } from "../Enfasis";

/**
 * Lo que dice el análisis de una lección sobre su unidad: si se cumplieron los objetivos (y por qué) y qué unidad
 * viene. Va encima del análisis de la conversación. Sin estado: se prueba con un resultado de ejemplo.
 */
export function ResumenLeccion({ leccion, perfilId }: { leccion: ResultadoLeccion; perfilId?: string }) {
  const { objetivosCumplidos, porQue, unidad, unidadSiguiente } = leccion;
  const repite = !objetivosCumplidos && unidadSiguiente !== null && unidadSiguiente.id === unidad?.id;
  return (
    <section
      aria-labelledby="resultado-leccion"
      className={`flex flex-col gap-4 rounded-2xl border p-6 ${objetivosCumplidos ? "border-exito/40 bg-exito-suave" : "border-aviso/40 bg-aviso-suave"}`}
    >
      <h2 id="resultado-leccion" className={`flex items-center gap-2.5 text-lg font-bold ${objetivosCumplidos ? "text-exito" : "text-aviso"}`}>
        {objetivosCumplidos ? <CircleCheck aria-hidden className="size-5" /> : <RotateCcw aria-hidden className="size-5" />}
        {objetivosCumplidos ? "Objetivos de la unidad cumplidos" : "Objetivos de la unidad aún sin cumplir"}
      </h2>
      {unidad && (
        <p className="text-sm text-tinta-suave">
          Unidad {unidad.nivel}: <span className="font-semibold text-tinta">{unidad.titulo}</span>
        </p>
      )}
      <p className="leading-relaxed">
        <Enfasis texto={porQue} />
      </p>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-linea pt-4 font-semibold">
        <ArrowRight aria-hidden className="size-4 text-tinta-suave" />
        {unidadSiguiente === null
          ? "Has terminado todas las unidades del currículo: a partir de ahora, conversaciones."
          : repite
            ? `Siguiente lección: repetir «${unidadSiguiente.titulo}».`
            : `Siguiente unidad: ${unidadSiguiente.titulo} (${unidadSiguiente.nivel}).`}
        {perfilId && (
          <Link href={RUTAS.curriculo(perfilId)} className="ml-auto inline-flex min-h-11 items-center text-sm font-normal text-acento-tinta underline underline-offset-4">
            Ver el currículo
          </Link>
        )}
      </p>
    </section>
  );
}
