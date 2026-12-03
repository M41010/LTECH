"use client";

import {
  ArrowLeft,
  BookOpen,
  ChevronRight,
  ClipboardCheck,
  Flame,
  Gauge,
  History,
  Map as IconoMapa,
  MessageCircle,
  Repeat,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  type DetallePerfil,
  useAbrirSesion,
  useBorrarSesion,
  useDetallePerfil,
  useEvaluacionesPerfil,
  useIdiomas,
  useSesionesPerfil,
} from "@/cliente/consultas";
import {
  duracion,
  fechaLarga,
  fechaRelativa,
  NOMBRES_ESTADO_SESION,
  NOMBRES_MODO,
  NOMBRES_TIPO_SESION,
  nombreIdioma,
  plural,
} from "@/cliente/formato";
import { RUTAS } from "@/cliente/navegacion";
import { textoRachaCorto } from "@/cliente/progreso";
import { textoPlano } from "@/lib/enfasis";
import { nivelGlobal } from "@/lib/mcer";
import type { EstadoSesion, Sesion } from "@/lib/tipos";
import { Boton, EnlaceBoton } from "../Boton";
import { BotonSesionDeHoy } from "../BotonSesionDeHoy";
import { Etiqueta } from "../Correccion";
import { AccionesDialogo, Dialogo } from "../Dialogo";
import { Cargando, ErrorCarga, Hueco, mensajeDeError, Vacio } from "../Estados";
import { FichaError } from "../FichaError";
import { Pagina } from "../MarcoApp";
import { NivelesPorDestreza, NivelGlobal } from "../Niveles";
import { TablaComparacion } from "../resumen/ComparacionEvaluacion";
import { Seccion } from "../resumen/ResumenConversacion";

const TONO_ESTADO: Record<EstadoSesion, "neutro" | "acento" | "aviso" | "peligro" | "exito"> = {
  en_curso: "acento",
  finalizada: "aviso",
  analizada: "neutro",
  fallida: "peligro",
};

function FilaSesion({ sesion, alBorrar }: { sesion: Sesion; alBorrar: (sesion: Sesion) => void }) {
  const enCurso = sesion.estado === "en_curso";
  const href = enCurso ? RUTAS.sesion(sesion.id) : RUTAS.resumen(sesion.id);
  const Icono = sesion.tipo === "evaluacion" ? ClipboardCheck : sesion.tipo === "leccion" ? BookOpen : MessageCircle;
  const minutos = duracion(sesion.duracionSegundos);
  return (
    <li className="group relative flex items-start gap-3 rounded-xl border border-transparent px-3 py-3.5 transition-colors hover:border-linea hover:bg-superficie sm:gap-4">
      <Icono aria-hidden className="mt-1 size-5 shrink-0 text-tinta-suave" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {/* El enlace cubre toda la fila; el botón de borrar queda por encima. */}
          <Link href={href} className="font-semibold after:absolute after:inset-0 after:rounded-xl">
            {NOMBRES_TIPO_SESION[sesion.tipo]} · {fechaRelativa(sesion.iniciadaEn)}
          </Link>
          {sesion.estado !== "analizada" && <Etiqueta tono={TONO_ESTADO[sesion.estado]}>{NOMBRES_ESTADO_SESION[sesion.estado]}</Etiqueta>}
          {minutos && <span className="text-sm text-tinta-suave">{minutos}</span>}
        </div>
        {sesion.resumen && <p className="line-clamp-2 text-sm leading-relaxed text-tinta-suave">{textoPlano(sesion.resumen)}</p>}
      </div>
      <button
        type="button"
        onClick={() => alBorrar(sesion)}
        aria-label={`Borrar la ${NOMBRES_TIPO_SESION[sesion.tipo].toLowerCase()} del ${fechaLarga(sesion.iniciadaEn)}`}
        className="relative z-[1] inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-tinta-suave opacity-100 transition hover:bg-peligro-suave hover:text-peligro focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
      >
        <Trash2 aria-hidden className="size-4" />
      </button>
      <ChevronRight aria-hidden className="mt-1 hidden size-5 shrink-0 text-tinta-suave sm:block" />
    </li>
  );
}

function Historial({ perfilId }: { perfilId: string }) {
  const sesiones = useSesionesPerfil(perfilId);
  const borrar = useBorrarSesion();
  const [aBorrar, setABorrar] = useState<Sesion | null>(null);

  const cerrar = () => {
    borrar.reset();
    setABorrar(null);
  };

  return (
    <Seccion titulo="Historial" icono={<History className="size-4" />} cuenta={sesiones.data?.length}>
      {sesiones.isPending ? (
        <Cargando etiqueta="Cargando el historial…">
          <div className="flex flex-col gap-2">
            {[0, 1, 2].map((i) => (
              <Hueco key={i} className="h-16" />
            ))}
          </div>
        </Cargando>
      ) : sesiones.isError ? (
        <ErrorCarga error={sesiones.error} reintentar={() => sesiones.refetch()} />
      ) : sesiones.data.length === 0 ? (
        <Vacio titulo="Todavía no hay sesiones">Tu primera conversación aparecerá aquí, con su resumen.</Vacio>
      ) : (
        <ul className="-mx-3 flex flex-col">
          {sesiones.data.map((sesion) => (
            <FilaSesion key={sesion.id} sesion={sesion} alBorrar={setABorrar} />
          ))}
        </ul>
      )}

      <Dialogo
        abierto={aBorrar !== null}
        alCerrar={cerrar}
        rol="alertdialog"
        titulo="¿Borrar esta sesión?"
        descripcion={
          aBorrar && (
            <>
              <span className="block">
                Se borrará la {NOMBRES_TIPO_SESION[aBorrar.tipo].toLowerCase()} del {fechaLarga(aBorrar.iniciadaEn)}: la
                conversación, su análisis o su evaluación. No se puede deshacer.
              </span>
              <span className="mt-2 block">
                También se borran los ejemplos de errores que salieron de ella y las tarjetas nuevas que aún no has
                repasado. Si era una evaluación, tus niveles vuelven a los de la anterior.
              </span>
              {aBorrar.tipo === "leccion" && (
                <span className="mt-2 block">
                  Tu avance en el currículo no cambia: si quieres repetir la unidad, elígela en el currículo.
                </span>
              )}
            </>
          )
        }
      >
        {borrar.isError && (
          <p role="alert" className="font-semibold text-peligro">
            {mensajeDeError(borrar.error)}
          </p>
        )}
        <AccionesDialogo>
          <Boton variante="secundario" onClick={cerrar} autoFocus>
            Cancelar
          </Boton>
          <Boton
            variante="peligro"
            cargando={borrar.isPending}
            textoCargando="Borrando…"
            icono={<Trash2 aria-hidden className="size-4" />}
            onClick={() => aBorrar && borrar.mutate(aBorrar, { onSuccess: cerrar })}
          >
            Borrar la sesión
          </Boton>
        </AccionesDialogo>
      </Dialogo>
    </Seccion>
  );
}

/**
 * Reevaluarse antes de tiempo (ADR 0015): con la fecha de la próxima. Solo si ya hay una evaluación, aún no toca (si
 * toca, lo dice el aviso de arriba) y no hay otra sesión a medias.
 */
function ReevaluarAhora({ detalle }: { detalle: DetallePerfil }) {
  const router = useRouter();
  const abrir = useAbrirSesion();
  const { perfil, sesionEnCurso } = detalle;
  if (perfil.evaluacionPendiente || perfil.reevaluacionPendiente || sesionEnCurso || !perfil.proximaReevaluacion) return null;
  return (
    <div className="flex flex-col items-start gap-2 rounded-xl bg-hundido px-4 py-3">
      <p className="text-sm text-tinta-suave">Próxima reevaluación: {fechaLarga(perfil.proximaReevaluacion)}.</p>
      <Boton
        variante="sutil"
        tamano="pequeno"
        onClick={() => abrir.mutate({ perfilId: perfil.id, tipo: "evaluacion" }, { onSuccess: ({ sesion }) => router.push(RUTAS.sesion(sesion.id)) })}
        cargando={abrir.isPending}
        textoCargando="Preparando la reevaluación…"
        icono={<ClipboardCheck aria-hidden className="size-4" />}
      >
        Reevaluarme ahora
      </Boton>
      {abrir.isError && (
        <p role="alert" className="text-sm font-semibold text-peligro">
          {mensajeDeError(abrir.error)}
        </p>
      )}
    </div>
  );
}

function Evaluaciones({ detalle }: { detalle: DetallePerfil }) {
  const perfilId = detalle.perfil.id;
  const evaluaciones = useEvaluacionesPerfil(perfilId);
  return (
    <Seccion titulo="Evaluaciones" icono={<Gauge className="size-4" />} cuenta={evaluaciones.data?.length}>
      <ReevaluarAhora detalle={detalle} />
      {evaluaciones.isPending ? (
        <Cargando etiqueta="Cargando las evaluaciones…">
          <Hueco className="h-16" />
        </Cargando>
      ) : evaluaciones.isError ? (
        <ErrorCarga error={evaluaciones.error} reintentar={() => evaluaciones.refetch()} />
      ) : evaluaciones.data.length === 0 ? (
        <Vacio titulo="Sin evaluaciones todavía">Al terminar la evaluación inicial verás aquí tu nivel por destrezas.</Vacio>
      ) : (
        <ul className="flex flex-col gap-3">
          {evaluaciones.data.map((evaluacion) => {
            const global = nivelGlobal(evaluacion.niveles);
            return (
              <li key={evaluacion.id}>
                <details className="group rounded-xl border border-linea bg-superficie">
                  <summary className="flex cursor-pointer list-none items-center gap-4 rounded-xl px-5 py-4 marker:hidden">
                    <span className="cifra w-12 text-3xl text-acento-tinta">{global ?? "—"}</span>
                    <span className="flex flex-col">
                      <span className="font-semibold">{evaluacion.tipo === "inicial" ? "Evaluación inicial" : "Reevaluación"}</span>
                      <span className="text-sm text-tinta-suave">{fechaLarga(evaluacion.creadaEn)}</span>
                    </span>
                    <ChevronRight aria-hidden className="ml-auto size-5 text-tinta-suave transition-transform group-open:rotate-90" />
                  </summary>
                  <div className="flex flex-col gap-5 border-t border-linea px-5 py-5">
                    {evaluacion.comparacion ? (
                      <>
                        <TablaComparacion comparacion={evaluacion.comparacion} />
                        <p className="leading-relaxed">{textoPlano(evaluacion.comparacion.comentario)}</p>
                      </>
                    ) : (
                      <NivelesPorDestreza niveles={evaluacion.niveles} compacto />
                    )}
                    {evaluacion.justificacion && <p className="leading-relaxed text-tinta-suave">{textoPlano(evaluacion.justificacion)}</p>}
                  </div>
                </details>
              </li>
            );
          })}
        </ul>
      )}
    </Seccion>
  );
}

export function PantallaPerfil({ perfilId }: { perfilId: string }) {
  const detalle = useDetallePerfil(perfilId);
  const idiomas = useIdiomas();

  if (detalle.isPending) {
    return (
      <Pagina>
        <Cargando etiqueta="Cargando el idioma…">
          <div className="flex flex-col gap-6">
            <Hueco className="h-12 w-64" />
            <Hueco className="h-64 rounded-2xl" />
          </div>
        </Cargando>
      </Pagina>
    );
  }
  if (detalle.isError) {
    return (
      <Pagina>
        <ErrorCarga titulo="No se ha podido cargar este idioma" error={detalle.error} reintentar={() => detalle.refetch()} />
      </Pagina>
    );
  }

  const { perfil, erroresFrecuentes, vocabularioPendiente } = detalle.data;
  const idioma = idiomas.data?.find((i) => i.codigo === perfil.idioma);

  return (
    <Pagina>
      <header className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex flex-col gap-2">
          <Link href={RUTAS.inicio} className="inline-flex min-h-11 items-center gap-1.5 self-start rounded-md text-sm text-tinta-suave hover:text-tinta">
            <ArrowLeft aria-hidden className="size-4" />
            Inicio
          </Link>
          <h1 className="titulo text-5xl">{nombreIdioma(perfil.idioma, idiomas.data)}</h1>
          <p className="text-tinta-suave">
            {NOMBRES_MODO[perfil.modo].nombre}
            {perfil.fechaUltimaEvaluacion && ` · Última evaluación: ${fechaLarga(perfil.fechaUltimaEvaluacion)}`}
          </p>
          <Link
            href={RUTAS.progreso(perfilId)}
            className="inline-flex min-h-11 items-center gap-1.5 self-start rounded-lg text-sm font-semibold text-acento-tinta hover:underline hover:underline-offset-4"
          >
            <Flame aria-hidden className="size-4" />
            {detalle.data.racha ? `${textoRachaCorto(detalle.data.racha)} · ` : ""}Ver tu progreso
            <ChevronRight aria-hidden className="size-4" />
          </Link>
        </div>
        <BotonSesionDeHoy detalle={detalle.data} />
      </header>

      <section aria-label="Niveles" className="grid gap-8 rounded-2xl border border-linea bg-superficie p-6 sm:p-8 md:grid-cols-[auto_minmax(0,1fr)] md:gap-14">
        <NivelGlobal nivel={perfil.nivelGlobal} tamano="enorme" />
        <NivelesPorDestreza niveles={perfil.niveles} />
      </section>

      <div className="grid gap-12 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex flex-col gap-12">
          <Historial perfilId={perfilId} />
        </div>
        <div className="flex flex-col gap-12">
          <Seccion titulo="Currículo" icono={<IconoMapa className="size-4" />}>
            {perfil.unidadActual ? (
              <p className="leading-relaxed">
                <span className="text-tinta-suave">Unidad actual · {perfil.unidadActual.nivel}</span>
                <span className="block text-lg font-semibold">{perfil.unidadActual.titulo}</span>
                {perfil.unidadActual.estado === "completada" && <span className="text-sm text-exito">Completada</span>}
              </p>
            ) : (
              <p className="text-tinta-suave">Este idioma aún no tiene currículo: tus sesiones son conversaciones libres.</p>
            )}
            {perfil.unidadActual && (
              <EnlaceBoton href={RUTAS.curriculo(perfilId)} variante="sutil" className="self-start">
                Ver el currículo y elegir unidad
                <ChevronRight aria-hidden className="size-4" />
              </EnlaceBoton>
            )}
          </Seccion>
          <Seccion titulo="Vocabulario" icono={<Repeat className="size-4" />}>
            {vocabularioPendiente > 0 ? (
              <div className="flex flex-col items-start gap-2">
                <EnlaceBoton href={RUTAS.repaso(perfilId)} icono={<Repeat aria-hidden className="size-4" />}>
                  Repasar ({vocabularioPendiente})
                </EnlaceBoton>
                <p className="text-sm text-tinta-suave">
                  {plural(vocabularioPendiente, "expresión toca", "expresiones tocan")} repasar ahora. Unos minutos bastan.
                </p>
              </div>
            ) : (
              <p className="text-tinta-suave">Vocabulario al día: no hay nada que repasar ahora.</p>
            )}
            <EnlaceBoton href={RUTAS.vocabulario(perfilId)} variante="sutil" className="self-start">
              Ver todo el vocabulario
              <ChevronRight aria-hidden className="size-4" />
            </EnlaceBoton>
          </Seccion>
          <Seccion titulo="Errores más frecuentes" icono={<TriangleAlert className="size-4" />}>
            {erroresFrecuentes.length === 0 ? (
              <Vacio titulo="Ningún error activo">Los errores que repitas aparecerán aquí.</Vacio>
            ) : (
              <ul className="flex flex-col gap-3">
                {erroresFrecuentes.map((error) => (
                  <li key={error.id}>
                    <FichaError error={error} categorias={idioma?.categoriasError} lang={perfil.idioma} />
                  </li>
                ))}
              </ul>
            )}
            <EnlaceBoton href={RUTAS.errores(perfilId)} variante="sutil" className="self-start">
              Ver todos los errores
              <ChevronRight aria-hidden className="size-4" />
            </EnlaceBoton>
          </Seccion>
          <Evaluaciones detalle={detalle.data} />
        </div>
      </div>
    </Pagina>
  );
}
