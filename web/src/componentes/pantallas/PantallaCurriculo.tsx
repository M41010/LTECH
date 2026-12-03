"use client";

import { ArrowLeft, CircleCheck, Map as IconoMapa, Target } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useCurriculo, useDetallePerfil, useElegirUnidad, useIdiomas } from "@/cliente/consultas";
import { nombreIdioma } from "@/cliente/formato";
import { RUTAS } from "@/cliente/navegacion";
import { DESCRIPCIONES_NIVEL } from "@/lib/mcer";
import type { EstadoUnidad, Modo, NivelMcer, UnidadCurriculo } from "@/lib/tipos";
import { Boton } from "../Boton";
import { BotonSesionDeHoy } from "../BotonSesionDeHoy";
import { Etiqueta } from "../Correccion";
import { Cargando, ErrorCarga, Hueco, mensajeDeError, Vacio } from "../Estados";
import { Pagina } from "../MarcoApp";

const ESTADOS: Record<EstadoUnidad, { nombre: string; tono: "neutro" | "acento" | "exito" }> = {
  pendiente: { nombre: "Pendiente", tono: "neutro" },
  en_curso: { nombre: "En curso", tono: "acento" },
  completada: { nombre: "Completada", tono: "exito" },
};

const EXPLICACION: Record<Modo, string> = {
  desde_cero:
    "La sesión de hoy sigue estas unidades en orden: una lección por unidad hasta que cumplas sus objetivos, y entonces pasas a la siguiente. Si quieres, elige otra.",
  perfeccionamiento:
    "Cada unidad es un registro o una situación para practicar. Elige una: tus conversaciones y lecciones irán sobre ella hasta que cambies.",
};

/** Las unidades agrupadas por nivel, en el orden del currículo. */
function porNivel(unidades: UnidadCurriculo[]): [NivelMcer, UnidadCurriculo[]][] {
  const grupos = new Map<NivelMcer, UnidadCurriculo[]>();
  for (const u of unidades) grupos.set(u.nivel, [...(grupos.get(u.nivel) ?? []), u]);
  return [...grupos.entries()];
}

function FichaUnidad({
  unidad,
  actual,
  eligiendo,
  alElegir,
}: {
  unidad: UnidadCurriculo;
  actual: boolean;
  eligiendo: boolean;
  alElegir: () => void;
}) {
  const estado = ESTADOS[unidad.estado];
  return (
    <li
      aria-current={actual ? "step" : undefined}
      className={`flex flex-col gap-3 rounded-xl border p-5 ${actual ? "border-acento/60 bg-acento-suave/40" : "border-linea bg-superficie"}`}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="cifra w-8 text-2xl text-tinta-suave tabular-nums">{unidad.orden}</span>
        <h3 className="font-semibold">{unidad.titulo}</h3>
        <span className="flex flex-wrap items-center gap-2">
          <Etiqueta tono={estado.tono}>{estado.nombre}</Etiqueta>
          {actual && <Etiqueta tono="acento">Unidad actual</Etiqueta>}
        </span>
        {!actual && (
          <Boton variante="secundario" tamano="pequeno" className="ml-auto" cargando={eligiendo} textoCargando="Cambiando…" onClick={alElegir}>
            {unidad.estado === "completada" ? "Repasar esta unidad" : "Trabajar esta unidad"}
          </Boton>
        )}
      </div>
      {unidad.objetivos.length > 0 && (
        <ul className="flex flex-col gap-1.5 pl-11 text-sm leading-relaxed text-tinta-suave">
          {unidad.objetivos.map((objetivo) => (
            <li key={objetivo} className="flex gap-2">
              {unidad.estado === "completada" ? (
                <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-exito" />
              ) : (
                <Target aria-hidden className="mt-0.5 size-4 shrink-0" />
              )}
              <span>{objetivo}</span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export function PantallaCurriculo({ perfilId }: { perfilId: string }) {
  const curriculo = useCurriculo(perfilId);
  const detalle = useDetallePerfil(perfilId);
  const idiomas = useIdiomas();
  const elegir = useElegirUnidad(perfilId);
  const [elegida, setElegida] = useState<string | null>(null);

  const codigo = detalle.data?.perfil.idioma;
  const modo = detalle.data?.perfil.modo;
  const unidades = curriculo.data?.unidades ?? [];
  const completadas = unidades.filter((u) => u.estado === "completada").length;
  const recienElegida = elegir.isSuccess ? unidades.find((u) => u.id === elegir.data.perfil.unidadActual?.id) : undefined;

  const alElegir = (unidad: UnidadCurriculo) => {
    setElegida(unidad.id);
    elegir.mutate(unidad.id);
  };

  let contenido;
  if (curriculo.isPending) {
    contenido = (
      <Cargando etiqueta="Cargando el currículo…">
        <div className="flex flex-col gap-3">
          {[0, 1, 2, 3].map((i) => (
            <Hueco key={i} className="h-24" />
          ))}
        </div>
      </Cargando>
    );
  } else if (curriculo.isError) {
    contenido = <ErrorCarga titulo="No se ha podido cargar el currículo" error={curriculo.error} reintentar={() => curriculo.refetch()} />;
  } else if (unidades.length === 0) {
    contenido = (
      <Vacio icono={<IconoMapa aria-hidden className="size-8" />} titulo="Este idioma aún no tiene currículo">
        Tus sesiones serán conversaciones libres, adaptadas a tu nivel y a tus errores.
      </Vacio>
    );
  } else {
    contenido = (
      <div className="flex flex-col gap-10">
        {porNivel(unidades).map(([nivel, lista]) => (
          <section key={nivel} aria-labelledby={`nivel-${nivel}`} className="flex flex-col gap-4">
            <h2 id={`nivel-${nivel}`} className="flex items-baseline gap-3 border-b border-linea pb-2">
              <span className="cifra text-3xl text-acento-tinta">{nivel}</span>
              <span className="text-sm font-bold tracking-wide text-tinta-suave uppercase">{DESCRIPCIONES_NIVEL[nivel].nombre}</span>
            </h2>
            <ol className="flex flex-col gap-3">
              {lista.map((unidad) => (
                <FichaUnidad
                  key={unidad.id}
                  unidad={unidad}
                  actual={unidad.id === curriculo.data.unidadActualId}
                  eligiendo={elegir.isPending && elegida === unidad.id}
                  alElegir={() => alElegir(unidad)}
                />
              ))}
            </ol>
          </section>
        ))}
      </div>
    );
  }

  return (
    <Pagina estrecha>
      <header className="flex flex-col gap-3">
        <Link href={RUTAS.perfil(perfilId)} className="inline-flex min-h-11 items-center gap-1.5 self-start rounded-md text-sm text-tinta-suave hover:text-tinta">
          <ArrowLeft aria-hidden className="size-4" />
          {codigo ? nombreIdioma(codigo, idiomas.data) : "Tu idioma"}
        </Link>
        <h1 className="titulo text-4xl sm:text-5xl">Tu currículo</h1>
        {modo && <p className="max-w-xl text-lg leading-relaxed text-tinta-suave">{EXPLICACION[modo]}</p>}
        {unidades.length > 0 && (
          <p className="text-sm text-tinta-suave">
            {completadas} de {unidades.length} unidades completadas.
          </p>
        )}
      </header>

      <div role="status" className="empty:hidden">
        {recienElegida && (
          <div className="flex flex-col items-start gap-4 rounded-2xl border border-acento/40 bg-acento-suave p-5">
            <p className="leading-relaxed text-acento-tinta">
              Ahora estás en <strong>{recienElegida.titulo}</strong>.
              {recienElegida.estado === "completada" && " Ya la completaste: con una lección la repasas."}
            </p>
            {detalle.data && <BotonSesionDeHoy detalle={detalle.data} tamano="normal" />}
          </div>
        )}
      </div>
      {elegir.isError && (
        <p role="alert" className="font-semibold text-peligro">
          {mensajeDeError(elegir.error)}
        </p>
      )}

      {contenido}
    </Pagina>
  );
}
