"use client";

/**
 * Piezas comunes de los gráficos del panel de progreso (SVG propio, sin librerías): el ancho medido, el punto activo
 * con ratón y teclado, el tooltip, la leyenda y la tabla con los mismos datos.
 *
 * Reglas (skill dataviz): el tooltip nunca es la única forma de leer un valor (cada gráfico tiene su tabla y un
 * resumen en texto); el teclado enseña lo mismo que el ratón; el texto va con los colores de texto, nunca con el
 * de la serie.
 */
import { Table2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

/** Ancho disponible del contenedor (con `ResizeObserver`). Antes de medir (servidor, pruebas), `inicial`. */
export function useAncho<T extends HTMLElement>(inicial = 640) {
  const ref = useRef<T | null>(null);
  const [ancho, setAncho] = useState(inicial);
  useEffect(() => {
    const nodo = ref.current;
    if (!nodo || typeof ResizeObserver === "undefined") return;
    const observador = new ResizeObserver(([entrada]) => {
      const medido = Math.floor(entrada?.contentRect.width ?? 0);
      if (medido > 0) setAncho(medido);
    });
    observador.observe(nodo);
    return () => observador.disconnect();
  }, []);
  return { ref, ancho };
}

/**
 * El punto activo de un gráfico de `total` puntos: con el ratón (lo pone el gráfico) o con el teclado sobre el
 * contenedor (flechas, Inicio, Fin; `paso` para arriba/abajo, p. ej. 7 en un calendario por semanas).
 */
export function usePuntoActivo(total: number, { pasoVertical = 0 }: { pasoVertical?: number } = {}) {
  const [activo, setActivo] = useState<number | null>(null);
  const valido = activo !== null && activo < total ? activo : null;

  const alTeclear = useCallback(
    (evento: KeyboardEvent) => {
      if (!total) return;
      const actual = valido ?? total - 1;
      const mover: Record<string, number> = {
        ArrowRight: actual + (pasoVertical ? pasoVertical : 1),
        ArrowLeft: actual - (pasoVertical ? pasoVertical : 1),
        Home: 0,
        End: total - 1,
      };
      if (pasoVertical) {
        mover.ArrowDown = actual + 1;
        mover.ArrowUp = actual - 1;
      }
      if (evento.key === "Escape") {
        setActivo(null);
        return;
      }
      const siguiente = mover[evento.key];
      if (siguiente === undefined) return;
      evento.preventDefault();
      setActivo(Math.min(total - 1, Math.max(0, siguiente)));
    },
    [total, valido, pasoVertical],
  );

  return {
    activo: valido,
    setActivo,
    /** Para el contenedor enfocable del gráfico. */
    propsTeclado: {
      tabIndex: 0,
      onKeyDown: alTeclear,
      onFocus: () => setActivo((a) => a ?? (total ? total - 1 : null)),
      onBlur: () => setActivo(null),
    },
  };
}

/**
 * Tooltip sobre el gráfico, en `x` (px dentro del contenedor, que debe ser `relative`). Primero el valor, fuerte;
 * debajo, de qué es. Se recoloca para no salirse por los lados.
 */
export function Tooltip({ x, y = 0, ancho, children }: { x: number; y?: number; ancho: number; children: ReactNode }) {
  const mitad = 90;
  const izquierda = Math.min(Math.max(x, mitad), Math.max(mitad, ancho - mitad));
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute z-10 w-max max-w-[180px] -translate-x-1/2 -translate-y-full rounded-lg border border-linea bg-superficie px-3 py-2 text-sm shadow-md"
      style={{ left: izquierda, top: y }}
    >
      {children}
    </div>
  );
}

/** Una fila del tooltip: la marca de la serie (una raya corta), el valor y el nombre. */
export function FilaTooltip({ color, valor, nombre }: { color?: string; valor: ReactNode; nombre: ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      {color && <span aria-hidden className="h-0.5 w-3 shrink-0 rounded-full" style={{ background: color }} />}
      <span className="font-semibold tabular-nums">{valor}</span>
      <span className="text-tinta-suave">{nombre}</span>
    </div>
  );
}

/** Lo que dice el punto activo, para el lector de pantalla. */
export function Anuncio({ children }: { children: ReactNode }) {
  return (
    <p className="sr-only" aria-live="polite">
      {children}
    </p>
  );
}

/** Leyenda: una marca con la forma del gráfico (raya para líneas, cuadro para barras o celdas) y el nombre. */
export function Leyenda({ elementos }: { elementos: { color: string; nombre: ReactNode; forma?: "linea" | "cuadro" }[] }) {
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-tinta-suave">
      {elementos.map(({ color, nombre, forma = "linea" }, i) => (
        <li key={i} className="flex items-center gap-1.5">
          <span
            aria-hidden
            className={forma === "linea" ? "h-0.5 w-4 rounded-full" : "size-3 rounded-[3px]"}
            style={{ background: color }}
          />
          {nombre}
        </li>
      ))}
    </ul>
  );
}

/** Los datos del gráfico en una tabla, plegada: la alternativa accesible (y la que se puede copiar). */
export function TablaDatos({
  titulo,
  columnas,
  filas,
}: {
  titulo: string;
  columnas: string[];
  filas: (string | number)[][];
}) {
  if (!filas.length) return null;
  return (
    <details className="group text-sm">
      <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-lg text-tinta-suave marker:hidden hover:text-tinta sm:pointer-fine:min-h-8">
        <Table2 aria-hidden className="size-4" />
        <span className="group-open:hidden">Ver los datos en una tabla</span>
        <span className="hidden group-open:inline">Ocultar la tabla</span>
      </summary>
      {/* Se desplaza dentro de su caja (en los dos sentidos), nunca la página; enfocable para hacerlo con el teclado. */}
      <div role="region" aria-label={titulo} tabIndex={0} className="mt-2 max-h-80 overflow-auto rounded-lg border border-linea">
        <table className="w-full border-collapse text-left whitespace-nowrap tabular-nums">
          <caption className="sr-only">{titulo}</caption>
          <thead className="sticky top-0 bg-hundido">
            <tr>
              {columnas.map((c) => (
                <th key={c} scope="col" className="px-3 py-2 font-semibold">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filas.map((fila, i) => (
              <tr key={i} className="border-t border-linea">
                {fila.map((celda, j) =>
                  j === 0 ? (
                    <th key={j} scope="row" className="px-3 py-1.5 font-normal">
                      {celda}
                    </th>
                  ) : (
                    <td key={j} className="px-3 py-1.5">
                      {celda}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

/** Cifra destacada: etiqueta, valor (sans, proporcional) y una línea de contexto. */
export function Cifra({ etiqueta, valor, detalle, icono }: { etiqueta: string; valor: ReactNode; detalle?: ReactNode; icono?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 rounded-xl border border-linea bg-superficie px-4 py-4 sm:px-5">
      <dt className="flex items-center gap-1.5 text-sm text-tinta-suave">
        {icono}
        {etiqueta}
      </dt>
      <dd className="text-3xl font-semibold tracking-tight">{valor}</dd>
      {detalle && <dd className="text-sm leading-snug text-tinta-suave">{detalle}</dd>}
    </div>
  );
}

/**
 * Barras horizontales ordenadas, de un solo color (una serie): nombre, barra y cifra en la punta. Para comparar
 * partes (categorías de error, tarjetas por estado). Los valores van en texto: no hace falta tooltip.
 */
export function ListaBarras({
  titulo,
  filas,
}: {
  titulo: string;
  filas: { clave: string; nombre: ReactNode; valor: number; texto: string }[];
}) {
  const maximo = Math.max(1, ...filas.map((f) => f.valor));
  return (
    <ul aria-label={titulo} className="flex flex-col gap-3">
      {filas.map((f) => (
        <li key={f.clave} className="grid grid-cols-1 gap-1 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)] sm:items-center sm:gap-4">
          <span className="truncate text-sm">{f.nombre}</span>
          {/*
           * La barra en su pista y la cifra en una columna de ancho fijo: todas las pistas miden lo mismo (las barras
           * se comparan) y la cifra nunca se sale de la tarjeta.
           */}
          <span className="grid grid-cols-[minmax(2rem,1fr)_10rem] items-center gap-2">
            <span aria-hidden className="block">
              {f.valor > 0 && <span className="block h-3 rounded-r-[4px] bg-serie-1" style={{ width: `${(f.valor / maximo) * 100}%` }} />}
            </span>
            <span className="text-sm whitespace-nowrap text-tinta-suave tabular-nums">{f.texto}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
