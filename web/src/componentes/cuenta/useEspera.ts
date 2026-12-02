"use client";

import { useEffect, useState } from "react";

/** «4:05», «0:09». */
export function formatoEspera(segundos: number): string {
  const s = Math.max(0, Math.ceil(segundos));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * Cuenta atrás tras un 429 (`Retry-After`). `empezar(segundos)` la pone en marcha; `restantes` es 0 cuando
 * ya se puede volver a intentar.
 */
export function useEspera() {
  const [hasta, setHasta] = useState<number | null>(null);
  const [ahora, setAhora] = useState(() => Date.now());

  useEffect(() => {
    if (hasta === null) return;
    const reloj = window.setInterval(() => {
      const momento = Date.now();
      setAhora(momento);
      if (momento >= hasta) {
        setHasta(null);
        window.clearInterval(reloj);
      }
    }, 1000);
    return () => window.clearInterval(reloj);
  }, [hasta]);

  const restantes = hasta === null ? 0 : Math.max(0, Math.ceil((hasta - ahora) / 1000));
  return {
    restantes,
    empezar: (segundos: number) => {
      const momento = Date.now();
      setAhora(momento);
      setHasta(momento + segundos * 1000);
    },
  };
}
