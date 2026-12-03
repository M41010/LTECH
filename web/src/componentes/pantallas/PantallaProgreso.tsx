"use client";

import { ArrowLeft, BookMarked, CalendarDays, Clock, Flame, Gauge, MessageCircle, PartyPopper, Sprout, Trophy, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";
import { useDetallePerfil, useIdiomas, useProgreso } from "@/cliente/consultas";
import { fechaRelativa, NOMBRES_ESTADO_TARJETA, nombreCategoria, nombreIdioma, patronLegible, plural } from "@/cliente/formato";
import { RUTAS } from "@/cliente/navegacion";
import {
  desdeDePeriodo,
  diaRelativo,
  dias,
  hoyEnZona,
  minutosLegibles,
  PERIODO_POR_DEFECTO,
  PERIODOS,
  porcentaje,
  textoRacha,
  zonaDelNavegador,
  type Periodo,
} from "@/cliente/progreso";
import { ESTADOS_TARJETA } from "@/lib/fsrs";
import type { Progreso } from "@/lib/progreso";
import type { CategoriaError } from "@/lib/tipos";
import { EnlaceBoton } from "../Boton";
import { Cargando, ErrorCarga, Hueco, Vacio } from "../Estados";
import { Pagina } from "../MarcoApp";
import { GraficoErrores } from "../progreso/GraficoErrores";
import { GraficoNiveles } from "../progreso/GraficoNiveles";
import { GraficoRepasos } from "../progreso/GraficoRepasos";
import { MapaActividad } from "../progreso/MapaActividad";
import { Cifra, ListaBarras } from "../progreso/piezas";
import { Seccion } from "../resumen/ResumenConversacion";

/** Sin nada que enseñar: ni sesiones, ni evaluaciones, ni errores, ni tarjetas. */
export function progresoVacio(p: Progreso): boolean {
  return (
    p.actividad.totalSesiones === 0 &&
    p.niveles.length === 0 &&
    p.errores.activos + p.errores.superados === 0 &&
    p.vocabulario.total === 0
  );
}

function Constancia({ progreso }: { progreso: Progreso }) {
  const { racha, totalSesiones, totalMinutos, dias: diasActividad } = progreso.actividad;
  return (
    <Seccion titulo="Constancia" icono={<CalendarDays className="size-4" />}>
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Cifra
          etiqueta="Racha actual"
          icono={<Flame aria-hidden className="size-4 text-acento" />}
          valor={dias(racha.actual)}
          detalle={textoRacha(racha)}
        />
        <Cifra
          etiqueta="Racha máxima"
          icono={<Trophy aria-hidden className="size-4 text-acento" />}
          valor={dias(racha.maxima)}
          detalle={racha.ultimoDia ? `Última sesión: ${diaRelativo(racha.ultimoDia, progreso.hoy)}` : undefined}
        />
        <Cifra etiqueta="Sesiones" icono={<MessageCircle aria-hidden className="size-4 text-acento" />} valor={totalSesiones} detalle="Terminadas y analizadas" />
        <Cifra etiqueta="Tiempo practicando" icono={<Clock aria-hidden className="size-4 text-acento" />} valor={minutosLegibles(totalMinutos)} />
      </dl>
      <div className="rounded-2xl border border-linea bg-superficie p-5 sm:p-6">
        <h3 className="mb-4 font-semibold">Últimos 90 días</h3>
        <MapaActividad dias={diasActividad} />
      </div>
    </Seccion>
  );
}

function SelectorPeriodo({ periodo, alCambiar }: { periodo: Periodo; alCambiar: (p: Periodo) => void }) {
  const nombre = useId();
  return (
    <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <legend className="sr-only">Periodo de las gráficas</legend>
      <span aria-hidden className="text-sm font-semibold text-tinta-suave">
        Periodo
      </span>
      <div className="flex gap-1 rounded-xl bg-hundido p-1">
        {PERIODOS.map((p) => (
          <label
            key={p.valor}
            className="relative inline-flex min-h-11 cursor-pointer items-center rounded-lg px-3.5 text-sm font-semibold text-tinta-suave transition-colors hover:text-tinta has-[:checked]:bg-superficie has-[:checked]:text-tinta has-[:checked]:shadow-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-acento"
          >
            <input type="radio" name={nombre} value={p.valor} checked={periodo === p.valor} onChange={() => alCambiar(p.valor)} className="sr-only" />
            {p.nombre}
          </label>
        ))}
      </div>
      <span className="text-sm text-tinta-suave">Cambia el nivel, los errores y la tasa de acierto. La actividad es siempre de los últimos 90 días.</span>
    </fieldset>
  );
}

function Nivel({ progreso, periodo }: { progreso: Progreso; periodo: Periodo }) {
  return (
    <Seccion titulo="Nivel" icono={<Gauge className="size-4" />}>
      {progreso.niveles.length === 0 ? (
        <Vacio titulo={periodo === "todo" ? "Aún no tienes ninguna evaluación" : "Ninguna evaluación en este periodo"}>
          {periodo === "todo"
            ? "Al terminar la evaluación inicial verás aquí tu nivel por destrezas y cómo cambia con cada reevaluación."
            : "Elige un periodo más largo para ver tus evaluaciones anteriores."}
        </Vacio>
      ) : (
        <GraficoNiveles puntos={progreso.niveles} desde={progreso.desde} hoy={progreso.hoy} />
      )}
    </Seccion>
  );
}

function Errores({
  progreso,
  perfilId,
  categoriasIdioma,
  idioma,
}: {
  progreso: Progreso;
  perfilId: string;
  categoriasIdioma: CategoriaError[] | undefined;
  idioma: string | undefined;
}) {
  const { activos, superados, semanas, categorias, superadosRecientes } = progreso.errores;
  const sinErrores = activos + superados === 0 && categorias.length === 0;
  return (
    <Seccion titulo="Errores" icono={<TriangleAlert className="size-4" />}>
      {sinErrores ? (
        <Vacio titulo="Ningún error registrado todavía">
          Cuando el tutor detecte errores que se repiten, verás aquí cuántos tienes activos y cuántos has superado.
        </Vacio>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3">
            <Cifra etiqueta="Activos ahora" valor={activos} detalle="Los que siguen saliendo" />
            <Cifra etiqueta="Superados" valor={superados} detalle="Varias sesiones sin aparecer" />
          </dl>
          <div className="rounded-2xl border border-linea bg-superficie p-5 sm:p-6">
            <h3 className="mb-4 font-semibold">Activos y superados por semana</h3>
            <GraficoErrores semanas={semanas} />
          </div>
          <div className="grid gap-6 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <div className="flex flex-col gap-4 rounded-2xl border border-linea bg-superficie p-5 sm:p-6">
              <h3 className="font-semibold">Categorías más frecuentes</h3>
              {categorias.length === 0 ? (
                <p className="text-sm text-tinta-suave">Ningún error en este periodo.</p>
              ) : (
                <ListaBarras
                  titulo="Categorías de error, de más a menos apariciones"
                  filas={categorias.map((c) => ({
                    clave: c.categoria,
                    nombre: nombreCategoria(c.categoria, categoriasIdioma),
                    valor: c.apariciones,
                    texto: `${plural(c.apariciones, "vez", "veces")} · ${plural(c.errores, "patrón", "patrones")}`,
                  }))}
                />
              )}
            </div>
            <div className="flex flex-col gap-4 rounded-2xl border border-linea bg-superficie p-5 sm:p-6">
              <h3 className="font-semibold">Superados hace poco</h3>
              {superadosRecientes.length === 0 ? (
                <p className="text-sm leading-relaxed text-tinta-suave">
                  Ninguno en este periodo. Un error se supera cuando pasa varias sesiones sin aparecer.
                </p>
              ) : (
                <ul className="flex flex-col gap-3">
                  {superadosRecientes.map((e) => (
                    <li key={e.id} className="flex items-start gap-2.5">
                      <PartyPopper aria-hidden className="mt-0.5 size-4 shrink-0 text-exito" />
                      <span className="flex flex-col">
                        <span lang={idioma}>{patronLegible(e.clavePatron)}</span>
                        <span className="text-sm text-tinta-suave">
                          {nombreCategoria(e.categoria, categoriasIdioma)} · superado {fechaRelativa(e.superadoEn)}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <Link href={RUTAS.errores(perfilId)} className="mt-auto inline-flex min-h-11 items-center self-start text-sm text-tinta-suave underline underline-offset-2 hover:text-tinta">
                Ver todos los errores
              </Link>
            </div>
          </div>
        </>
      )}
    </Seccion>
  );
}

function Vocabulario({ progreso, perfilId }: { progreso: Progreso; perfilId: string }) {
  const v = progreso.vocabulario;
  return (
    <Seccion titulo="Vocabulario" icono={<BookMarked className="size-4" />}>
      {v.total === 0 ? (
        <Vacio titulo="Sin vocabulario todavía">Las expresiones nuevas de tus sesiones se guardan como tarjetas y aparecerán aquí.</Vacio>
      ) : (
        <>
          <div className="grid gap-6 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <dl className="grid grid-cols-2 gap-3 md:grid-cols-1">
              <Cifra etiqueta="Tarjetas" valor={v.total} detalle={<Link href={RUTAS.vocabulario(perfilId)} className="underline underline-offset-2 hover:text-tinta">Ver todo el vocabulario</Link>} />
              <Cifra
                etiqueta="Tasa de acierto"
                valor={porcentaje(v.tasaAcierto)}
                detalle={v.repasos ? `${v.aciertos} de ${plural(v.repasos, "repaso")} con «Bien» o «Fácil»` : "Sin repasos en este periodo"}
              />
            </dl>
            <div className="flex flex-col gap-4 rounded-2xl border border-linea bg-superficie p-5 sm:p-6">
              <h3 className="font-semibold">Tarjetas por estado</h3>
              <ListaBarras
                titulo="Tarjetas por estado de repaso"
                filas={ESTADOS_TARJETA.map((estado) => ({
                  clave: estado,
                  nombre: NOMBRES_ESTADO_TARJETA[estado],
                  valor: v.porEstado[estado],
                  texto: `${v.porEstado[estado]} (${porcentaje(v.porEstado[estado] / v.total)})`,
                }))}
              />
            </div>
          </div>
          <div className="rounded-2xl border border-linea bg-superficie p-5 sm:p-6">
            <h3 className="mb-4 font-semibold">Repasos por día · últimos 90 días</h3>
            {v.repasosPorDia.some((d) => d.repasos > 0) ? (
              <GraficoRepasos dias={v.repasosPorDia} />
            ) : (
              <p className="text-sm text-tinta-suave">Ningún repaso en los últimos 90 días.</p>
            )}
          </div>
        </>
      )}
    </Seccion>
  );
}

/** `/perfiles/[id]/progreso`: racha, actividad, nivel, errores y vocabulario de un idioma. */
export function PantallaProgreso({ perfilId }: { perfilId: string }) {
  const [periodo, setPeriodo] = useState<Periodo>(PERIODO_POR_DEFECTO);
  const desde = desdeDePeriodo(periodo, hoyEnZona(zonaDelNavegador()));
  const progreso = useProgreso(perfilId, desde);
  const detalle = useDetallePerfil(perfilId);
  const idiomas = useIdiomas();
  const codigo = detalle.data?.perfil.idioma;
  const categorias = idiomas.data?.find((i) => i.codigo === codigo)?.categoriasError;

  return (
    <Pagina>
      <header className="flex flex-col gap-3">
        <Link href={RUTAS.perfil(perfilId)} className="inline-flex min-h-11 items-center gap-1.5 self-start rounded-md text-sm text-tinta-suave hover:text-tinta">
          <ArrowLeft aria-hidden className="size-4" />
          {codigo ? nombreIdioma(codigo, idiomas.data) : "Tu idioma"}
        </Link>
        <h1 className="titulo text-4xl sm:text-5xl">Tu progreso</h1>
      </header>

      {progreso.isPending ? (
        <Cargando etiqueta="Cargando tu progreso…">
          <div className="flex flex-col gap-6">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[0, 1, 2, 3].map((i) => (
                <Hueco key={i} className="h-28 rounded-xl" />
              ))}
            </div>
            <Hueco className="h-56 rounded-2xl" />
            <Hueco className="h-64 rounded-2xl" />
          </div>
        </Cargando>
      ) : progreso.isError ? (
        <ErrorCarga titulo="No se ha podido cargar tu progreso" error={progreso.error} reintentar={() => progreso.refetch()} />
      ) : progresoVacio(progreso.data) && periodo === PERIODO_POR_DEFECTO ? (
        <Vacio icono={<Sprout aria-hidden className="size-6" />} titulo="Haz tu primera sesión para empezar a ver tu progreso">
          <p>Aquí verás tu racha de días, el tiempo que practicas, cómo sube tu nivel y los errores que vas dejando atrás.</p>
          <EnlaceBoton href={RUTAS.perfil(perfilId)} className="mt-4">
            Ir a la sesión de hoy
          </EnlaceBoton>
        </Vacio>
      ) : (
        <>
          <Constancia progreso={progreso.data} />
          <SelectorPeriodo periodo={periodo} alCambiar={setPeriodo} />
          {/* Al cambiar de periodo, lo anterior se queda atenuado hasta que llega lo nuevo. */}
          <div aria-busy={progreso.isPlaceholderData} className={`flex flex-col gap-12 transition-opacity ${progreso.isPlaceholderData ? "opacity-60" : ""}`}>
            <Nivel progreso={progreso.data} periodo={periodo} />
            <Errores progreso={progreso.data} perfilId={perfilId} categoriasIdioma={categorias} idioma={codigo} />
            <Vocabulario progreso={progreso.data} perfilId={perfilId} />
          </div>
        </>
      )}
    </Pagina>
  );
}
