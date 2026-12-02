"use client";

import { useEffect, useState } from "react";
import { formatoEspera } from "./cuenta/useEspera";

const PASOS_CONVERSACION = [
  "Releyendo la conversación…",
  "Buscando los errores que se repiten…",
  "Comparando con tus sesiones anteriores…",
  "Apuntando las expresiones nuevas…",
  "Preparando la tarea para mañana…",
];

const PASOS_EVALUACION = [
  "Releyendo la conversación…",
  "Valorando la gramática y el vocabulario…",
  "Valorando la expresión escrita y la comprensión…",
  "Situando cada destreza en el MCER…",
];

/** Segundos desde que se monta, de uno en uno. */
function useSegundos(): number {
  const [segundos, setSegundos] = useState(0);
  useEffect(() => {
    const inicio = Date.now();
    const reloj = window.setInterval(() => setSegundos(Math.floor((Date.now() - inicio) / 1000)), 1000);
    return () => window.clearInterval(reloj);
  }, []);
  return segundos;
}

/**
 * Espera mientras la API analiza la sesión (puede tardar decenas de segundos): una barra que se mueve,
 * qué se está haciendo (a modo de guía, cambia cada pocos segundos) y el tiempo que lleva, para que no
 * parezca colgado.
 */
export function EsperaAnalisis({ evaluacion = false }: { evaluacion?: boolean }) {
  const segundos = useSegundos();
  const pasos = evaluacion ? PASOS_EVALUACION : PASOS_CONVERSACION;
  const paso = pasos[Math.min(Math.floor(segundos / 7), pasos.length - 1)];

  return (
    <div className="flex flex-col gap-4">
      <div
        role="progressbar"
        aria-label={evaluacion ? "Calculando tu nivel" : "Analizando la sesión"}
        className="relative h-1.5 overflow-hidden rounded-full bg-hundido"
      >
        <div className="progreso-indeterminado absolute inset-y-0 left-0 w-2/5 rounded-full bg-acento" />
      </div>
      <p aria-live="polite" className="text-lg">
        {paso}
      </p>
      <p className="text-sm text-tinta-suave tabular-nums">
        {segundos < 20
          ? "Suele tardar menos de un minuto. No cierres esta página."
          : `Llevamos ${formatoEspera(segundos)}. A veces tarda un poco más: sigue en marcha.`}
      </p>
    </div>
  );
}
