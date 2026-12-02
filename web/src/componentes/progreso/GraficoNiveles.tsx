"use client";

import type { PointerEvent } from "react";
import { fechaLarga } from "@/cliente/formato";
import { escalaLineal, indiceMasCercano, msDeDia, seriesConNivel, tramosEscalon, type SerieNivel } from "@/cliente/progreso";
import { NOMBRES_DESTREZA } from "@/lib/mcer";
import type { Dia, PuntoNivel } from "@/lib/progreso";
import { DESTREZAS, NIVELES_MCER, type Destreza } from "@/lib/tipos";
import { Anuncio, FilaTooltip, TablaDatos, Tooltip, useAncho, usePuntoActivo } from "./piezas";

const ALTO = 156;
const M = { arriba: 10, derecha: 12, abajo: 24, izquierda: 30 };
const DIA_MS = 86_400_000;
const formatoMes = new Intl.DateTimeFormat("es-ES", { month: "short", year: "2-digit" });

const nombreSerie = (s: SerieNivel) => (s === "global" ? "Nivel global" : NOMBRES_DESTREZA[s]);
const nivelEn = (p: PuntoNivel, s: SerieNivel) => (s === "global" ? p.global : p.niveles[s]);
const tipoEvaluacion = (p: PuntoNivel) => (p.tipo === "inicial" ? "Evaluación inicial" : "Reevaluación");

/**
 * La marca de cada evaluación: círculo lleno la inicial y rombo hueco cada reevaluación (ADR 0015). Se distinguen
 * por la forma, no por el color (un solo tono para todo el gráfico).
 */
function Marca({ punto, cx, cy, activa }: { punto: PuntoNivel; cx: number; cy: number; activa: boolean }) {
  if (punto.tipo === "inicial") {
    return <circle cx={cx} cy={cy} r={activa ? 5 : 4} fill="var(--serie-1)" stroke="var(--superficie)" strokeWidth={2} />;
  }
  const r = activa ? 6 : 5;
  return (
    <path
      d={`M${cx},${cy - r} L${cx + r},${cy} L${cx},${cy + r} L${cx - r},${cy} Z`}
      fill="var(--superficie)"
      stroke="var(--serie-1)"
      strokeWidth={2}
      strokeLinejoin="round"
    />
  );
}

/** Leyenda de las marcas, con las mismas formas que el gráfico. */
function LeyendaMarcas() {
  return (
    <p className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-tinta-suave">
      <span className="inline-flex items-center gap-1.5">
        <svg width={12} height={12} aria-hidden>
          <circle cx={6} cy={6} r={4.5} fill="var(--serie-1)" />
        </svg>
        Evaluación inicial
      </span>
      <span className="inline-flex items-center gap-1.5">
        <svg width={14} height={14} aria-hidden>
          <path d="M7,1.5 L12.5,7 L7,12.5 L1.5,7 Z" fill="var(--superficie)" stroke="var(--serie-1)" strokeWidth={2} strokeLinejoin="round" />
        </svg>
        Reevaluación
      </span>
    </p>
  );
}

/**
 * Un panel (múltiplo pequeño) por serie: el nivel como escalón en el tiempo, con los seis niveles del MCER en el
 * eje (A1 abajo, C2 arriba). Un solo tono para todas: cada panel es una serie y su título la nombra.
 */
function PanelNivel({ serie, puntos, inicio, fin }: { serie: SerieNivel; puntos: PuntoNivel[]; inicio: number; fin: number }) {
  const { ref, ancho } = useAncho<HTMLDivElement>(300);
  const tramos = tramosEscalon(puntos, serie, inicio, fin);
  const { activo, setActivo, propsTeclado } = usePuntoActivo(tramos.length);
  const x = escalaLineal([inicio, fin], [M.izquierda, ancho - M.derecha]);
  const y = escalaLineal([0, NIVELES_MCER.length - 1], [ALTO - M.abajo, M.arriba]);
  const xs = tramos.map((t) => x(t.desde));

  // Escalón: horizontal en cada tramo y vertical al cambiar de nivel.
  const camino = tramos.map((t, i) => `${i ? "L" : "M"}${x(t.desde)},${y(t.indice)} L${x(t.hasta)},${y(t.indice)}`).join(" ");
  const actual = tramos.at(-1);
  const tramoActivo = activo !== null ? tramos[activo] : undefined;

  const alMover = (e: PointerEvent<SVGSVGElement>) => {
    if (!xs.length) return;
    setActivo(indiceMasCercano(xs, e.clientX - e.currentTarget.getBoundingClientRect().left));
  };
  const texto = (i: number) => {
    const t = tramos[i]!;
    return `${nivelEn(t.punto, serie)} · ${tipoEvaluacion(t.punto)} del ${fechaLarga(t.punto.fecha)}`;
  };

  return (
    <figure className="flex flex-col gap-2 rounded-xl border border-linea bg-superficie p-4">
      <figcaption className="flex items-baseline justify-between gap-3">
        <span className="text-sm font-semibold">{nombreSerie(serie)}</span>
        <span className="text-sm text-tinta-suave">
          Ahora <span className="cifra text-lg text-tinta">{actual ? NIVELES_MCER[actual.indice] : "—"}</span>
        </span>
      </figcaption>
      <div
        ref={ref}
        role="group"
        aria-label={`${nombreSerie(serie)} en el tiempo. Usa las flechas para recorrer las evaluaciones.`}
        className="relative w-full rounded-lg"
        {...propsTeclado}
      >
        <svg width={ancho} height={ALTO} aria-hidden className="block" onPointerMove={alMover} onPointerLeave={() => setActivo(null)}>
          {NIVELES_MCER.map((n, i) => (
            <g key={n}>
              <line x1={M.izquierda} x2={ancho - M.derecha} y1={y(i)} y2={y(i)} className="stroke-rejilla" strokeWidth={1} />
              <text x={0} y={y(i) + 4} className="fill-tinta-suave text-[11px]">
                {n}
              </text>
            </g>
          ))}
          <text x={M.izquierda} y={ALTO - 6} className="fill-tinta-suave text-[11px]">
            {formatoMes.format(new Date(inicio)).replace(".", "")}
          </text>
          <text x={ancho - M.derecha} y={ALTO - 6} textAnchor="end" className="fill-tinta-suave text-[11px]">
            hoy
          </text>
          {tramoActivo && activo !== null && (
            <line x1={xs[activo]} x2={xs[activo]} y1={M.arriba} y2={ALTO - M.abajo} className="stroke-linea-fuerte" strokeWidth={1} />
          )}
          <path d={camino} fill="none" stroke="var(--serie-1)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {tramos.map((t, i) => (
            <Marca key={t.punto.fecha} punto={t.punto} cx={x(t.desde)} cy={y(t.indice)} activa={i === activo} />
          ))}
        </svg>
        {tramoActivo && activo !== null && (
          <Tooltip x={xs[activo] ?? 0} y={y(tramoActivo.indice) - 8} ancho={ancho}>
            <FilaTooltip valor={nivelEn(tramoActivo.punto, serie)} nombre={tipoEvaluacion(tramoActivo.punto).toLowerCase()} />
            <div className="text-tinta-suave">{fechaLarga(tramoActivo.punto.fecha)}</div>
          </Tooltip>
        )}
        <Anuncio>{activo !== null && tramoActivo ? `${nombreSerie(serie)}: ${texto(activo)}.` : ""}</Anuncio>
      </div>
    </figure>
  );
}

/**
 * Evolución del nivel: el global y cada destreza evaluada, en paneles con el mismo eje de tiempo (del principio del
 * periodo, o de la primera evaluación, a hoy). Las destrezas sin evaluar se nombran debajo.
 */
export function GraficoNiveles({ puntos, desde, hoy }: { puntos: PuntoNivel[]; desde: Dia | null; hoy: Dia }) {
  const series = seriesConNivel(puntos, DESTREZAS);
  const sinEvaluar = DESTREZAS.filter((d) => !series.includes(d));
  const fin = msDeDia(hoy) + DIA_MS;
  const primera = puntos.length ? Date.parse(puntos[0]!.fecha) : fin;
  // Sin periodo, desde la primera evaluación (con un margen); con periodo, desde su principio.
  const inicio = desde ? msDeDia(desde) : Math.min(primera, fin - 14 * DIA_MS) - DIA_MS;

  return (
    <div className="flex flex-col gap-4">
      {puntos.some((p) => p.tipo === "reevaluacion") && <LeyendaMarcas />}
      <div className="grid gap-4 sm:grid-cols-2">
        {series.map((s) => (
          <PanelNivel key={s} serie={s} puntos={puntos} inicio={inicio} fin={fin} />
        ))}
      </div>
      {sinEvaluar.length > 0 && (
        <p className="text-sm text-tinta-suave">
          Sin evaluar en este periodo: {sinEvaluar.map((d: Destreza) => NOMBRES_DESTREZA[d].toLowerCase()).join(", ")}.
          {sinEvaluar.some((d) => d.endsWith("_oral")) && " Las orales se evaluarán cuando las sesiones tengan voz."}
        </p>
      )}
      <TablaDatos
        titulo="Evaluaciones: nivel global y por destreza"
        columnas={["Fecha", "Tipo", ...series.map(nombreSerie)]}
        filas={puntos.map((p) => [fechaLarga(p.fecha), tipoEvaluacion(p), ...series.map((s) => nivelEn(p, s) ?? "—")])}
      />
    </div>
  );
}
