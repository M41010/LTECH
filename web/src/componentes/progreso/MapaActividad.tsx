"use client";

import {
  diaLargo,
  etiquetasMeses,
  LEYENDA_CALOR,
  minutosLegibles,
  nivelCalor,
  resumenActividad,
  semanasCalendario,
} from "@/cliente/progreso";
import { plural } from "@/cliente/formato";
import type { DiaActividad } from "@/lib/progreso";
import { Anuncio, FilaTooltip, Leyenda, TablaDatos, Tooltip, useAncho, usePuntoActivo } from "./piezas";

const NOMBRES_FILA = ["L", "", "X", "", "V", "", ""];
const IZQUIERDA = 22;
const ARRIBA = 18;
const HUECO = 3;

const color = (nivel: number) => `var(--calor-${nivel})`;

function textoDia(d: DiaActividad): string {
  return d.sesiones ? `${plural(d.sesiones, "sesión", "sesiones")} · ${minutosLegibles(d.minutos)}` : "Sin sesiones";
}

/**
 * Mapa de actividad de los últimos 90 días, tipo calendario: una columna por semana (de lunes a domingo) y el color
 * por minutos de práctica (rampa ordinal de un tono; ver `UMBRALES_CALOR`). Con el teclado: flechas izquierda y
 * derecha cambian de semana, arriba y abajo de día.
 */
export function MapaActividad({ dias }: { dias: DiaActividad[] }) {
  const { ref, ancho } = useAncho<HTMLDivElement>(320);
  const semanas = semanasCalendario(dias);
  const meses = etiquetasMeses(semanas);
  const { activo, setActivo, propsTeclado } = usePuntoActivo(dias.length, { pasoVertical: 7 });

  // Celdas cuadradas que llenan el ancho, entre 12 y 22 px.
  const celda = Math.max(12, Math.min(22, Math.floor((ancho - IZQUIERDA) / Math.max(1, semanas.length)) - HUECO));
  const paso = celda + HUECO;
  const anchoSvg = IZQUIERDA + semanas.length * paso;
  const altoSvg = ARRIBA + 7 * paso;
  // Posición de cada día en el calendario (los huecos de la primera semana desplazan los índices).
  const desfase = semanas[0]?.findIndex((d) => d !== null) ?? 0;
  const posicion = (i: number) => ({ columna: Math.floor((i + desfase) / 7), fila: (i + desfase) % 7 });
  const diaActivo = activo !== null ? dias[activo] : undefined;
  const resumen = resumenActividad(dias);

  return (
    <div className="flex flex-col gap-4">
      <div
        ref={ref}
        role="group"
        aria-label="Mapa de actividad de los últimos 90 días. Usa las flechas para recorrer los días."
        aria-describedby="resumen-actividad"
        className="relative w-full rounded-lg"
        {...propsTeclado}
      >
        <svg width={anchoSvg} height={altoSvg} aria-hidden className="block max-w-full overflow-visible" onPointerLeave={() => setActivo(null)}>
          {meses.map(({ columna, mes }) => (
            <text key={`${columna}-${mes}`} x={IZQUIERDA + columna * paso} y={11} className="fill-tinta-suave text-[11px]">
              {mes}
            </text>
          ))}
          {NOMBRES_FILA.map((nombre, fila) =>
            nombre ? (
              <text key={fila} x={0} y={ARRIBA + fila * paso + celda * 0.75} className="fill-tinta-suave text-[11px]">
                {nombre}
              </text>
            ) : null,
          )}
          {dias.map((d, i) => {
            const { columna, fila } = posicion(i);
            const x = IZQUIERDA + columna * paso;
            const y = ARRIBA + fila * paso;
            return (
              <rect
                key={d.dia}
                x={x}
                y={y}
                width={celda}
                height={celda}
                rx={3}
                fill={color(nivelCalor(d))}
                stroke={i === activo ? "var(--tinta)" : "none"}
                strokeWidth={2}
                data-dia={d.dia}
                onPointerEnter={() => setActivo(i)}
              />
            );
          })}
        </svg>
        {diaActivo && activo !== null && (
          <Tooltip x={IZQUIERDA + posicion(activo).columna * paso + celda / 2} y={ARRIBA + posicion(activo).fila * paso - 6} ancho={ancho}>
            <FilaTooltip valor={textoDia(diaActivo)} nombre="" />
            <div className="text-tinta-suave first-letter:uppercase">{diaLargo(diaActivo.dia)}</div>
          </Tooltip>
        )}
        <Anuncio>{diaActivo ? `${diaLargo(diaActivo.dia)}: ${textoDia(diaActivo)}.` : ""}</Anuncio>
      </div>

      <Leyenda elementos={LEYENDA_CALOR.map(({ nivel, texto }) => ({ color: color(nivel), nombre: texto, forma: "cuadro" as const }))} />
      <p id="resumen-actividad" className="text-sm leading-relaxed text-tinta-suave">
        {resumen}
      </p>
      <TablaDatos
        titulo="Días con sesión en los últimos 90 días"
        columnas={["Día", "Sesiones", "Minutos"]}
        filas={dias.filter((d) => d.sesiones > 0).map((d) => [diaLargo(d.dia), d.sesiones, d.minutos])}
      />
    </div>
  );
}
