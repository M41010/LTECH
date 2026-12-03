"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Home, MessageSquareText, RotateCcw, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import {
  claves,
  useDetallePerfil,
  useErroresPerfil,
  useEvaluacionesPerfil,
  useIdiomas,
  useSesion,
  type DetalleSesion,
} from "@/cliente/consultas";
import { duracion, fechaLarga, nombreIdioma } from "@/cliente/formato";
import { RUTAS } from "@/cliente/navegacion";
import { evaluacionDeSesion } from "@/cliente/reglas";
import type { Evaluacion } from "@/lib/tipos";
import { Boton, EnlaceBoton } from "../Boton";
import { BotonSesionDeHoy } from "../BotonSesionDeHoy";
import { DialogoFinalizar } from "../DialogoFinalizar";
import { Cargando, ErrorCarga, Hueco } from "../Estados";
import { Pagina } from "../MarcoApp";
import { ResumenConversacion } from "./ResumenConversacion";
import { ResumenEvaluacion } from "./ResumenEvaluacion";
import { ResumenLeccion } from "./ResumenLeccion";

function Esqueleto() {
  return (
    <Cargando etiqueta="Cargando el resumen…">
      <div className="flex flex-col gap-6">
        <Hueco className="h-10 w-2/3" />
        <Hueco className="h-24" />
        <Hueco className="h-20" />
        <Hueco className="h-40" />
      </div>
    </Cargando>
  );
}

/** El análisis no está (sesión fallida o a medias): qué pasa y cómo reintentarlo. */
function SinAnalisis({ datos }: { datos: DetalleSesion }) {
  const [reintentando, setReintentando] = useState(false);
  const fallida = datos.sesion.estado === "fallida";
  return (
    <div
      role={fallida ? "alert" : undefined}
      className="flex flex-col items-start gap-4 rounded-2xl border border-aviso/40 bg-aviso-suave p-6"
    >
      <p className="flex items-center gap-2 font-semibold text-aviso">
        <TriangleAlert aria-hidden className="size-5" />
        {fallida ? "El análisis de esta sesión ha fallado" : "El análisis aún no está listo"}
      </p>
      <p className="leading-relaxed">
        {fallida
          ? "La conversación está guardada, pero el tutor no pudo analizarla. Puedes intentarlo otra vez."
          : "La sesión ha terminado, pero su análisis no ha llegado. Si no aparece en un momento, reinténtalo."}
      </p>
      <Boton onClick={() => setReintentando(true)} icono={<RotateCcw aria-hidden className="size-4" />}>
        Reintentar el análisis
      </Boton>
      <DialogoFinalizar
        sesionId={datos.sesion.id}
        tipo={datos.sesion.tipo}
        abierto={reintentando}
        alCerrar={() => setReintentando(false)}
        confirmar={false}
      />
    </div>
  );
}

export function PantallaResumen({ sesionId }: { sesionId: string }) {
  const sesion = useSesion(sesionId);
  const perfilId = sesion.data?.sesion.perfilId;
  const perfil = useDetallePerfil(perfilId);
  const idiomas = useIdiomas();
  const esEvaluacion = sesion.data?.sesion.tipo === "evaluacion";
  const esLeccion = sesion.data?.sesion.tipo === "leccion";
  const conversacionAnalizada = !esEvaluacion && Boolean(sesion.data?.analisis);
  // Para enseñar la corrección de los errores que se superan con esta sesión.
  const superados = useErroresPerfil(
    conversacionAnalizada && sesion.data?.analisis?.erroresSuperados.length ? perfilId : undefined,
    "superado",
  );
  // La evaluación: la de `finalizar` si se acaba de hacer, la que mande la API o la de la lista del perfil.
  const recienHecha = useQuery<Evaluacion>({ queryKey: claves.evaluacionDeSesion(sesionId), enabled: false });
  const evaluacionDirecta = sesion.data?.evaluacion ?? recienHecha.data ?? null;
  const evaluaciones = useEvaluacionesPerfil(esEvaluacion && !evaluacionDirecta ? perfilId : undefined);

  const codigoIdioma = perfil.data?.perfil.idioma;
  const idioma = idiomas.data?.find((i) => i.codigo === codigoIdioma);

  let contenido;
  if (sesion.isPending) {
    contenido = <Esqueleto />;
  } else if (sesion.isError) {
    contenido = <ErrorCarga titulo="No se ha podido cargar el resumen" error={sesion.error} reintentar={() => sesion.refetch()} />;
  } else {
    const { sesion: datosSesion, analisis } = sesion.data;
    if (datosSesion.estado === "en_curso") {
      contenido = (
        <div className="flex flex-col items-start gap-4 rounded-2xl border border-linea bg-superficie p-6">
          <p className="text-lg leading-relaxed">Esta sesión sigue abierta: el resumen aparece al terminarla.</p>
          <EnlaceBoton href={RUTAS.sesion(sesionId)} icono={<MessageSquareText aria-hidden className="size-4" />}>
            Volver a la conversación
          </EnlaceBoton>
        </div>
      );
    } else if (esEvaluacion) {
      const evaluacion = evaluacionDirecta ?? (evaluaciones.data ? evaluacionDeSesion(datosSesion, evaluaciones.data) : null);
      if (evaluacion) contenido = <ResumenEvaluacion evaluacion={evaluacion} />;
      else if (evaluaciones.isPending && !evaluacionDirecta) contenido = <Esqueleto />;
      else if (evaluaciones.isError) {
        contenido = <ErrorCarga error={evaluaciones.error} reintentar={() => evaluaciones.refetch()} />;
      } else contenido = <SinAnalisis datos={sesion.data} />;
    } else if (analisis) {
      const { leccion } = sesion.data;
      contenido = (
        <div className="flex flex-col gap-12">
          {leccion && <ResumenLeccion leccion={leccion} perfilId={perfilId} />}
          <ResumenConversacion
            analisis={analisis}
            categorias={idioma?.categoriasError}
            superados={superados.data}
            lang={codigoIdioma}
          />
        </div>
      );
    } else {
      contenido = <SinAnalisis datos={sesion.data} />;
    }
  }

  const datosSesion = sesion.data?.sesion;
  const listo = datosSesion && datosSesion.estado !== "en_curso";
  const minutos = datosSesion ? duracion(datosSesion.duracionSegundos) : null;

  return (
    <Pagina estrecha>
      <header className="flex flex-col gap-3">
        {perfilId ? (
          <Link href={RUTAS.perfil(perfilId)} className="inline-flex min-h-11 items-center gap-1.5 self-start rounded-md text-sm text-tinta-suave hover:text-tinta">
            <ArrowLeft aria-hidden className="size-4" />
            {codigoIdioma ? nombreIdioma(codigoIdioma, idiomas.data) : "Tu idioma"}
          </Link>
        ) : (
          <Hueco className="h-5 w-20" />
        )}
        <h1 className="titulo text-4xl sm:text-5xl">
          {esEvaluacion ? "Tu nivel" : esLeccion ? "Resumen de la lección" : "Resumen de la sesión"}
        </h1>
        {datosSesion && (
          <p className="text-tinta-suave">
            {fechaLarga(datosSesion.iniciadaEn)}
            {minutos && ` · ${minutos}`}
          </p>
        )}
      </header>

      {contenido}

      {listo && (
        <nav aria-label="Qué hacer ahora" className="flex flex-col gap-4 border-t border-linea pt-8 sm:flex-row sm:flex-wrap sm:items-start">
          {(esEvaluacion || esLeccion) && perfil.data && !perfil.data.sesionEnCurso && !perfil.data.perfil.evaluacionPendiente ? (
            <BotonSesionDeHoy detalle={perfil.data} tamano="normal" />
          ) : (
            <EnlaceBoton href={RUTAS.inicio} icono={<Home aria-hidden className="size-4" />}>
              Volver al inicio
            </EnlaceBoton>
          )}
          <EnlaceBoton href={RUTAS.sesion(sesionId)} variante="secundario" icono={<MessageSquareText aria-hidden className="size-4" />}>
            Releer la conversación
          </EnlaceBoton>
        </nav>
      )}
    </Pagina>
  );
}
