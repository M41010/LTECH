"use client";

import type { PointerEvent } from "react";
import { diaCorto, escalaLineal, indiceMasCercano, indicesRepartidos, marcasEje } from "@/cliente/progreso";
import type { SemanaErrores } from "@/lib/progreso";
import { Anuncio, FilaTooltip, Leyenda, TablaDatos, Tooltip, useAncho, usePuntoActivo } from "./piezas";

const SERIES = [
  { clave: "activos", nombre: "Activos", color: "var(--serie-2)" },
  { clave: "superados", nombre: "Superados", color: "var(--serie-1)" },
] as const;

const ALTO = 220;
const M = { arriba: 14, derecha: 92, abajo: 28, izquierda: 32 };

const semanaDe = (s: SemanaErrores) => `semana del ${diaCorto(s.semana)}`;

/**
 * Errores activos y superados al final de cada semana: dos líneas en un solo eje (recuentos), con leyenda, la cifra
 * al final de cada línea y una línea vertical que sigue al ratón (o a las flechas) con las dos cifras de esa semana.
 */
export function GraficoErrores({ semanas }: { semanas: SemanaErrores[] }) {
  const { ref, ancho } = useAncho<HTMLDivElement>();
  const { activo, setActivo, propsTeclado } = usePuntoActivo(semanas.length);
  const marcas = marcasEje(Math.max(...semanas.flatMap((s) => [s.activos, s.superados])));
  const x = escalaLineal([0, Math.max(1, semanas.length - 1)], [M.izquierda, Math.max(M.izquierda + 1, ancho - M.derecha)]);
  const y = escalaLineal([0, marcas.at(-1) ?? 1], [ALTO - M.abajo, M.arriba]);
  const xs = semanas.map((_, i) => (semanas.length === 1 ? (M.izquierda + ancho - M.derecha) / 2 : x(i)));
  const ultima = semanas.at(-1);

  const camino = (clave: "activos" | "superados") => semanas.map((s, i) => `${i ? "L" : "M"}${xs[i]},${y(s[clave])}`).join(" ");

  const alMover = (e: PointerEvent<SVGSVGElement>) => {
    const caja = e.currentTarget.getBoundingClientRect();
    setActivo(indiceMasCercano(xs, e.clientX - caja.left));
  };

  // Cifras al final de cada línea, solo si no se pisan (si no, quedan la leyenda y el tooltip).
  const finales = ultima ? SERIES.map((s) => ({ ...s, valor: ultima[s.clave], y: y(ultima[s.clave]) })) : [];
  const caben = finales.length === 2 && Math.abs(finales[0]!.y - finales[1]!.y) >= 16;
  const semanaActiva = activo !== null ? semanas[activo] : undefined;

  return (
    <div className="flex flex-col gap-3">
      <Leyenda elementos={SERIES.map((s) => ({ color: s.color, nombre: s.nombre }))} />
      <div
        ref={ref}
        role="group"
        aria-label="Errores activos y superados por semana. Usa las flechas para recorrer las semanas."
        className="relative w-full rounded-lg"
        {...propsTeclado}
      >
        <svg width={ancho} height={ALTO} aria-hidden className="block" onPointerMove={alMover} onPointerLeave={() => setActivo(null)}>
          {marcas.map((m) => (
            <g key={m}>
              <line x1={M.izquierda} x2={ancho - M.derecha} y1={y(m)} y2={y(m)} className="stroke-rejilla" strokeWidth={1} />
              <text x={M.izquierda - 8} y={y(m) + 4} textAnchor="end" className="fill-tinta-suave text-[11px] tabular-nums">
                {m}
              </text>
            </g>
          ))}
          {indicesRepartidos(semanas.length, ancho < 420 ? 3 : 5).map((i) => (
            <text key={i} x={xs[i]} y={ALTO - 8} textAnchor="middle" className="fill-tinta-suave text-[11px]">
              {diaCorto(semanas[i]!.semana)}
            </text>
          ))}
          {semanaActiva && activo !== null && (
            <line x1={xs[activo]} x2={xs[activo]} y1={M.arriba} y2={ALTO - M.abajo} className="stroke-linea-fuerte" strokeWidth={1} />
          )}
          {SERIES.map((s) => (
            <path key={s.clave} d={camino(s.clave)} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          ))}
          {/* Marcas al final y en la semana activa, con un aro del color de la superficie. */}
          {SERIES.flatMap((s) =>
            [semanas.length - 1, ...(activo !== null && activo !== semanas.length - 1 ? [activo] : [])].map((i) =>
              semanas[i] ? (
                <circle key={`${s.clave}-${i}`} cx={xs[i]} cy={y(semanas[i][s.clave])} r={4} fill={s.color} stroke="var(--superficie)" strokeWidth={2} />
              ) : null,
            ),
          )}
          {caben &&
            finales.map((f) => (
              <text key={f.clave} x={(xs.at(-1) ?? 0) + 10} y={f.y + 4} className="fill-tinta text-xs">
                <tspan className="font-semibold tabular-nums">{f.valor}</tspan>
                <tspan className="fill-tinta-suave"> {f.nombre.toLowerCase()}</tspan>
              </text>
            ))}
        </svg>
        {semanaActiva && activo !== null && (
          <Tooltip x={xs[activo] ?? 0} y={M.arriba} ancho={ancho}>
            {SERIES.map((s) => (
              <FilaTooltip key={s.clave} color={s.color} valor={semanaActiva[s.clave]} nombre={s.nombre.toLowerCase()} />
            ))}
            <div className="mt-0.5 text-tinta-suave">{semanaDe(semanaActiva)}</div>
          </Tooltip>
        )}
        <Anuncio>
          {semanaActiva ? `${semanaDe(semanaActiva)}: ${semanaActiva.activos} activos, ${semanaActiva.superados} superados.` : ""}
        </Anuncio>
      </div>
      <TablaDatos
        titulo="Errores activos y superados al final de cada semana"
        columnas={["Semana", "Activos", "Superados"]}
        filas={semanas.map((s) => [semanaDe(s), s.activos, s.superados])}
      />
    </div>
  );
}
