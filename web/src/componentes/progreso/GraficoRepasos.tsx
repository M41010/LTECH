"use client";

import { plural } from "@/cliente/formato";
import { diaCorto, diaLargo, escalaLineal, indicesRepartidos, marcasEje } from "@/cliente/progreso";
import type { DiaRepasos } from "@/lib/progreso";
import { Anuncio, FilaTooltip, TablaDatos, Tooltip, useAncho, usePuntoActivo } from "./piezas";

const ALTO = 140;
const M = { arriba: 10, derecha: 4, abajo: 24, izquierda: 28 };

const texto = (d: DiaRepasos) => `${plural(d.repasos, "repaso")} · ${plural(d.aciertos, "acierto")}`;

/**
 * Repasos de vocabulario por día (últimos 90): columnas finas de un solo color que crecen desde la línea base, con la
 * punta redondeada. Cada columna (toda su franja, no solo lo pintado) responde al ratón y a las flechas.
 */
export function GraficoRepasos({ dias }: { dias: DiaRepasos[] }) {
  const { ref, ancho } = useAncho<HTMLDivElement>();
  const { activo, setActivo, propsTeclado } = usePuntoActivo(dias.length);
  const marcas = marcasEje(Math.max(0, ...dias.map((d) => d.repasos)), 3);
  const banda = (ancho - M.izquierda - M.derecha) / Math.max(1, dias.length);
  const grosor = Math.max(1, Math.min(24, banda - 2));
  const y = escalaLineal([0, marcas.at(-1) ?? 1], [ALTO - M.abajo, M.arriba]);
  const base = y(0);
  const centro = (i: number) => M.izquierda + i * banda + banda / 2;
  const diaActivo = activo !== null ? dias[activo] : undefined;

  /** Columna con la punta redondeada (4 px como mucho) y la base recta. */
  const columna = (i: number, valor: number) => {
    const alto = base - y(valor);
    const r = Math.min(4, grosor / 2, alto);
    const x0 = centro(i) - grosor / 2;
    const x1 = x0 + grosor;
    const arriba = base - alto;
    return `M${x0},${base} V${arriba + r} Q${x0},${arriba} ${x0 + r},${arriba} H${x1 - r} Q${x1},${arriba} ${x1},${arriba + r} V${base} Z`;
  };

  return (
    <div className="flex flex-col gap-3">
      <div
        ref={ref}
        role="group"
        aria-label="Repasos por día en los últimos 90 días. Usa las flechas para recorrer los días."
        className="relative w-full rounded-lg"
        {...propsTeclado}
      >
        <svg width={ancho} height={ALTO} aria-hidden className="block" onPointerLeave={() => setActivo(null)}>
          {marcas.map((m) => (
            <g key={m}>
              <line x1={M.izquierda} x2={ancho - M.derecha} y1={y(m)} y2={y(m)} className="stroke-rejilla" strokeWidth={1} />
              <text x={M.izquierda - 6} y={y(m) + 4} textAnchor="end" className="fill-tinta-suave text-[11px] tabular-nums">
                {m}
              </text>
            </g>
          ))}
          {indicesRepartidos(dias.length, ancho < 420 ? 3 : 4).map((i) => (
            <text key={i} x={centro(i)} y={ALTO - 6} textAnchor={i === 0 ? "start" : i === dias.length - 1 ? "end" : "middle"} className="fill-tinta-suave text-[11px]">
              {diaCorto(dias[i]!.dia)}
            </text>
          ))}
          {dias.map((d, i) => (
            <g key={d.dia} onPointerEnter={() => setActivo(i)}>
              {/* Zona de ratón: toda la franja del día. */}
              <rect x={M.izquierda + i * banda} y={M.arriba} width={banda} height={base - M.arriba} fill="transparent" />
              {d.repasos > 0 && <path d={columna(i, d.repasos)} fill="var(--serie-1)" opacity={activo === null || activo === i ? 1 : 0.55} />}
            </g>
          ))}
        </svg>
        {diaActivo && activo !== null && (
          <Tooltip x={centro(activo)} y={Math.min(y(diaActivo.repasos), base) - 6} ancho={ancho}>
            <FilaTooltip valor={plural(diaActivo.repasos, "repaso")} nombre={`· ${plural(diaActivo.aciertos, "acierto")}`} />
            <div className="text-tinta-suave first-letter:uppercase">{diaLargo(diaActivo.dia)}</div>
          </Tooltip>
        )}
        <Anuncio>{diaActivo ? `${diaLargo(diaActivo.dia)}: ${texto(diaActivo)}.` : ""}</Anuncio>
      </div>
      <TablaDatos
        titulo="Repasos por día en los últimos 90 días"
        columnas={["Día", "Repasos", "Aciertos"]}
        filas={dias.filter((d) => d.repasos > 0).map((d) => [diaLargo(d.dia), d.repasos, d.aciertos])}
      />
    </div>
  );
}
