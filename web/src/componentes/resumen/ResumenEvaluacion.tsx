import { Gauge, Quote, TrendingUp } from "lucide-react";
import { DESCRIPCIONES_NIVEL, nivelGlobal } from "@/lib/mcer";
import type { Evaluacion } from "@/lib/tipos";
import { Enfasis } from "../Enfasis";
import { NivelesPorDestreza, NivelGlobal } from "../Niveles";
import { TablaComparacion } from "./ComparacionEvaluacion";
import { Seccion } from "./ResumenConversacion";

/**
 * Resultado de una evaluación: nivel global (mediana de las destrezas, `@/lib/mcer`), por destreza y por qué. En una
 * reevaluación (ADR 0015), primero qué ha cambiado: antes → ahora por destreza y el comentario del tutor.
 */
export function ResumenEvaluacion({ evaluacion }: { evaluacion: Evaluacion }) {
  const global = nivelGlobal(evaluacion.niveles);
  const { comparacion } = evaluacion;
  return (
    <div className="flex flex-col gap-12">
      <div className="grid gap-8 rounded-2xl border border-linea bg-superficie p-6 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center sm:gap-12 sm:p-8">
        <NivelGlobal nivel={global} tamano="enorme" />
        {global ? (
          <div className="flex flex-col gap-2">
            <p className="text-sm font-bold tracking-wide text-tinta-suave uppercase">Tu nivel global</p>
            <p className="text-lg leading-relaxed">{DESCRIPCIONES_NIVEL[global].descripcion}</p>
            <p className="text-sm text-tinta-suave">
              Es la mediana de las destrezas evaluadas. Las orales llegarán con la voz.
            </p>
          </div>
        ) : (
          <p className="text-lg leading-relaxed">No ha habido suficiente conversación para situar tu nivel.</p>
        )}
      </div>

      {comparacion ? (
        <Seccion titulo="Qué ha cambiado" icono={<TrendingUp className="size-4" />}>
          <TablaComparacion comparacion={comparacion} />
          <p className="text-lg leading-relaxed whitespace-pre-line">
            <Enfasis texto={comparacion.comentario} />
          </p>
        </Seccion>
      ) : (
        <Seccion titulo="Nivel por destreza" icono={<Gauge className="size-4" />}>
          <NivelesPorDestreza niveles={evaluacion.niveles} />
        </Seccion>
      )}

      {evaluacion.justificacion && (
        <Seccion titulo="Por qué" icono={<Quote className="size-4" />}>
          <p className="text-lg leading-relaxed whitespace-pre-line">
            <Enfasis texto={evaluacion.justificacion} />
          </p>
        </Seccion>
      )}
    </div>
  );
}
