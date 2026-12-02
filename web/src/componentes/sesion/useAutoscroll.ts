"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

/** A menos de esto del final se considera que se está «abajo», siguiendo la conversación. */
const MARGEN_PX = 96;

function distanciaAlFinal(): number {
  const raiz = document.documentElement;
  return raiz.scrollHeight - (window.scrollY + window.innerHeight);
}

/**
 * Desplazamiento automático del chat que no pelea con la persona: mientras está abajo, cada cambio de
 * `contenido` baja hasta el final; si ha subido a leer, se queda donde está y `hayNuevo` avisa de que hay
 * algo más abajo (para enseñar «Ir al final»).
 */
export function useAutoscroll(contenido: unknown) {
  const pegado = useRef(true);
  const [abajo, setAbajo] = useState(true);
  const [hayNuevo, setHayNuevo] = useState(false);

  useEffect(() => {
    const alDesplazar = () => {
      const estaAbajo = distanciaAlFinal() <= MARGEN_PX;
      pegado.current = estaAbajo;
      setAbajo(estaAbajo);
      if (estaAbajo) setHayNuevo(false);
    };
    alDesplazar();
    window.addEventListener("scroll", alDesplazar, { passive: true });
    window.addEventListener("resize", alDesplazar);
    return () => {
      window.removeEventListener("scroll", alDesplazar);
      window.removeEventListener("resize", alDesplazar);
    };
  }, []);

  // Antes de pintar, para que el texto nuevo no se vea saltar.
  useLayoutEffect(() => {
    if (pegado.current) window.scrollTo({ top: document.documentElement.scrollHeight });
    else setHayNuevo(true);
  }, [contenido]);

  /** Baja al final (al enviar un mensaje, o con el botón «Ir al final»). */
  const irAlFinal = useCallback((suave = false) => {
    pegado.current = true;
    setHayNuevo(false);
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: suave ? "smooth" : "auto" });
  }, []);

  return { abajo, hayNuevo: hayNuevo && !abajo, irAlFinal };
}
