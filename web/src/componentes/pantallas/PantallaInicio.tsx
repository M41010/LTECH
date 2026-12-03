"use client";

import { BookMarked, ChevronRight, Flame, Languages, Map as IconoMapa, Plus, Repeat, TriangleAlert } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { useEnNavegador } from "@/cliente/useEnNavegador";
import { useDetallePerfil, useErroresPerfil, useIdiomas, usePerfiles, useYo } from "@/cliente/consultas";
import { fechaRelativa, NOMBRES_MODO, nombreIdioma, plural } from "@/cliente/formato";
import { RUTAS } from "@/cliente/navegacion";
import { textoRachaCorto } from "@/cliente/progreso";
import type { PerfilConRacha } from "@/lib/progreso";
import type { Idioma } from "@/lib/tipos";
import { EnlaceBoton } from "../Boton";
import { BotonSesionDeHoy } from "../BotonSesionDeHoy";
import { Cargando, ErrorCarga, Hueco } from "../Estados";
import { Pagina } from "../MarcoApp";
import { NivelesPorDestreza, NivelGlobal } from "../Niveles";
import { TareaManana } from "../TareaManana";

function saludo(hora: number): string {
  if (hora >= 6 && hora < 14) return "Buenos días";
  if (hora >= 14 && hora < 21) return "Buenas tardes";
  return "Buenas noches";
}

const formatoHoy = new Intl.DateTimeFormat("es-ES", { weekday: "long", day: "numeric", month: "long" });

/** El saludo depende de la hora del navegador: se pinta tras hidratar para no chocar con el servidor. */
function Saludo({ nombre }: { nombre: string | undefined }) {
  const enNavegador = useEnNavegador();
  const ahora = enNavegador ? new Date() : null;
  return (
    <header className="flex flex-col gap-1">
      <p className="text-sm text-tinta-suave first-letter:uppercase">{ahora ? formatoHoy.format(ahora) : " "}</p>
      <h1 className="titulo text-4xl sm:text-5xl">
        {ahora ? saludo(ahora.getHours()) : "Hola"}
        {nombre ? `, ${nombre}` : ""}.
      </h1>
    </header>
  );
}

function Dato({ icono, children, href }: { icono: ReactNode; children: ReactNode; href?: string }) {
  const contenido = (
    <>
      <span className="text-tinta-suave">{icono}</span>
      <span>{children}</span>
      {href && <ChevronRight aria-hidden className="ml-auto size-4 text-tinta-suave" />}
    </>
  );
  return href ? (
    <Link href={href} className="-mx-2 flex min-h-11 items-center gap-2.5 rounded-lg px-2 py-2 hover:bg-hundido">
      {contenido}
    </Link>
  ) : (
    <div className="flex items-center gap-2.5 py-2">{contenido}</div>
  );
}

function TarjetaIdioma({ perfil, idiomas }: { perfil: PerfilConRacha; idiomas: Idioma[] | undefined }) {
  const detalle = useDetallePerfil(perfil.id);
  const activos = useErroresPerfil(perfil.id, "activo");
  const idioma = idiomas?.find((i) => i.codigo === perfil.idioma);
  const nombre = nombreIdioma(perfil.idioma, idiomas);
  const tarea = detalle.data?.ultimaSesion?.tareaManana;

  return (
    <article aria-labelledby={`idioma-${perfil.id}`} className="overflow-hidden rounded-2xl border border-linea bg-superficie">
      <div className="grid gap-8 p-6 sm:p-8 md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="flex flex-col gap-6">
          <div className="flex flex-col gap-1">
            <h2 id={`idioma-${perfil.id}`} className="titulo text-3xl">
              <Link href={RUTAS.perfil(perfil.id)} className="hover:underline hover:decoration-1 hover:underline-offset-4">
                {nombre}
              </Link>
            </h2>
            <p className="text-sm text-tinta-suave">
              {idioma && idioma.nombreNativo !== idioma.nombre && <span lang={perfil.idioma}>{idioma.nombreNativo} · </span>}
              {NOMBRES_MODO[perfil.modo].nombre}
            </p>
          </div>
          <NivelGlobal nivel={perfil.nivelGlobal} />
          {detalle.isPending ? (
            <Hueco className="h-13 w-56" />
          ) : detalle.isError ? (
            <ErrorCarga titulo="No se ha podido cargar este idioma" error={detalle.error} reintentar={() => detalle.refetch()} />
          ) : (
            <BotonSesionDeHoy detalle={detalle.data} conDescripcion />
          )}
        </div>

        <div className="flex flex-col gap-6">
          {perfil.evaluacionPendiente && !perfil.nivelGlobal ? (
            <p className="rounded-xl bg-acento-suave px-4 py-3 leading-relaxed text-acento-tinta">
              Aún no sabemos tu nivel. La evaluación es una conversación normal con el tutor: al terminarla verás tu
              nivel por destrezas.
            </p>
          ) : (
            <NivelesPorDestreza niveles={perfil.niveles} compacto />
          )}
          <div className="flex flex-col border-t border-linea pt-3">
            <Dato icono={<Flame aria-hidden className={`size-4 ${perfil.racha.actual ? "text-acento" : ""}`} />} href={RUTAS.progreso(perfil.id)}>
              {textoRachaCorto(perfil.racha)}
              <span className="text-tinta-suave"> · Ver tu progreso</span>
            </Dato>
            {perfil.unidadActual && (
              <Dato icono={<IconoMapa aria-hidden className="size-4" />} href={RUTAS.curriculo(perfil.id)}>
                <span className="text-tinta-suave">Unidad: </span>
                {perfil.unidadActual.titulo}
              </Dato>
            )}
            <Dato icono={<TriangleAlert aria-hidden className="size-4" />} href={RUTAS.errores(perfil.id)}>
              {activos.isPending ? (
                <Hueco className="h-4 w-32" />
              ) : activos.isError ? (
                "Errores: no se han podido cargar"
              ) : (
                plural(activos.data.length, "error activo", "errores activos")
              )}
            </Dato>
            {detalle.isPending ? (
              <Dato icono={<Repeat aria-hidden className="size-4" />}>
                <Hueco className="h-4 w-40" />
              </Dato>
            ) : !detalle.data ? (
              <Dato icono={<Repeat aria-hidden className="size-4" />}>Vocabulario: no disponible</Dato>
            ) : detalle.data.vocabularioPendiente > 0 ? (
              <Dato icono={<Repeat aria-hidden className="size-4" />} href={RUTAS.repaso(perfil.id)}>
                <span className="font-semibold text-acento-tinta">Repasar ({detalle.data.vocabularioPendiente})</span>
                <span className="text-tinta-suave">
                  {" "}
                  · {plural(detalle.data.vocabularioPendiente, "expresión pendiente", "expresiones pendientes")}
                </span>
              </Dato>
            ) : (
              <Dato icono={<BookMarked aria-hidden className="size-4" />} href={RUTAS.vocabulario(perfil.id)}>
                Vocabulario al día
              </Dato>
            )}
          </div>
        </div>
      </div>
      {tarea && (
        <div className="border-t border-linea px-6 py-5 sm:px-8">
          <TareaManana
            tarea={tarea}
            pie={detalle.data?.ultimaSesion ? `De tu sesión de ${fechaRelativa(detalle.data.ultimaSesion.iniciadaEn)}.` : undefined}
          />
        </div>
      )}
    </article>
  );
}

function SinPerfiles() {
  return (
    <section className="flex flex-col items-start gap-6 rounded-2xl border border-linea bg-superficie p-8 sm:p-12">
      <Languages aria-hidden className="size-10 text-acento" strokeWidth={1.5} />
      <div className="flex max-w-xl flex-col gap-3">
        <h2 className="titulo text-3xl">Empieza por un idioma</h2>
        <p className="text-lg leading-relaxed text-tinta-suave">
          Elige el idioma y cómo quieres trabajarlo. Lo primero será una conversación de evaluación para saber tu nivel;
          a partir de ahí, una sesión al día.
        </p>
      </div>
      <EnlaceBoton href={RUTAS.nuevoPerfil} tamano="grande" icono={<Plus aria-hidden className="size-5" />}>
        Elegir idioma
      </EnlaceBoton>
    </section>
  );
}

export function PantallaInicio() {
  const yo = useYo();
  const perfiles = usePerfiles();
  const idiomas = useIdiomas();
  const quedanIdiomas = !idiomas.data || !perfiles.data || perfiles.data.length < idiomas.data.length;

  return (
    <Pagina>
      <Saludo nombre={yo.data?.usuario.nombre} />

      {perfiles.isPending ? (
        <Cargando etiqueta="Cargando tus idiomas…">
          <Hueco className="h-80 rounded-2xl" />
        </Cargando>
      ) : perfiles.isError ? (
        <ErrorCarga titulo="No se han podido cargar tus idiomas" error={perfiles.error} reintentar={() => perfiles.refetch()} />
      ) : perfiles.data.length === 0 ? (
        <SinPerfiles />
      ) : (
        <section aria-label="Tus idiomas" className="flex flex-col gap-6">
          {perfiles.data.map((perfil) => (
            <TarjetaIdioma key={perfil.id} perfil={perfil} idiomas={idiomas.data} />
          ))}
          {quedanIdiomas && (
            <EnlaceBoton
              href={RUTAS.nuevoPerfil}
              variante="sutil"
              className="self-start"
              icono={<Plus aria-hidden className="size-4" />}
            >
              Añadir otro idioma
            </EnlaceBoton>
          )}
        </section>
      )}
    </Pagina>
  );
}
