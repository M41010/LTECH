"use client";

import { ArrowRight, BellRing, BookOpen, ClipboardCheck, MessageCircle, TrendingUp } from "lucide-react";
import { useRouter } from "next/navigation";
import { useAbrirSesion, usePosponerReevaluacion, type DetallePerfil } from "@/cliente/consultas";
import { RUTAS } from "@/cliente/navegacion";
import { accionSesionDeHoy, otraSesionDeHoy, tocaReevaluacion, type AccionAbrir } from "@/cliente/reglas";
import { tituloAvisoReevaluacion } from "@/lib/reevaluacion";
import type { TipoSesion } from "@/lib/tipos";
import { Boton, type TamanoBoton } from "./Boton";
import { mensajeDeError } from "./Estados";

const ICONOS: Record<TipoSesion, typeof MessageCircle> = {
  evaluacion: ClipboardCheck,
  leccion: BookOpen,
  conversacion: MessageCircle,
};

const textoCargando = (tipo: TipoSesion) => (tipo === "leccion" ? "Preparando la lección…" : "Preparando la sesión…");

const textoOtra = (otra: AccionAbrir, titulo: string | undefined) =>
  otra.tipoSesion === "leccion" ? `O haz la lección${titulo ? `: ${titulo}` : ""}` : "O haz una conversación libre";

/**
 * Toca la reevaluación periódica (ADR 0015): un aviso con «Empezar», «Recordármelo en una semana» y, debajo, la
 * sesión de siempre por si hoy prefiere no evaluarse.
 */
function AvisoReevaluacion({ detalle, otra }: { detalle: Pick<DetallePerfil, "perfil">; otra: AccionAbrir | null }) {
  const router = useRouter();
  const abrir = useAbrirSesion();
  const posponer = usePosponerReevaluacion(detalle.perfil.id);
  const { perfil } = detalle;
  const titulo = perfil.fechaUltimaEvaluacion
    ? tituloAvisoReevaluacion(new Date(perfil.fechaUltimaEvaluacion), new Date())
    : "¿Vemos cuánto has avanzado?";
  const pidiendo = abrir.isPending ? abrir.variables.tipo : null;
  const ocupado = abrir.isPending || posponer.isPending;
  const abrirSesion = (tipo: TipoSesion) =>
    abrir.mutate({ perfilId: perfil.id, tipo }, { onSuccess: ({ sesion }) => router.push(RUTAS.sesion(sesion.id)) });
  const OtroIcono = ICONOS[otra?.tipoSesion ?? "conversacion"];
  const error = abrir.error ?? posponer.error;

  return (
    <section
      aria-labelledby={`reevaluacion-${perfil.id}`}
      className="flex w-full flex-col items-start gap-3 rounded-xl border border-acento/30 bg-acento-suave p-4 sm:max-w-md sm:p-5"
    >
      <h3 id={`reevaluacion-${perfil.id}`} className="flex items-start gap-2 font-semibold text-acento-tinta">
        <TrendingUp aria-hidden className="mt-0.5 size-5 shrink-0" />
        {titulo}
      </h3>
      <p className="text-sm leading-relaxed">
        Una conversación corta con el tutor, como la primera evaluación. Al terminar verás qué destrezas han subido, cuáles
        siguen igual y por qué.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Boton
          onClick={() => abrirSesion("evaluacion")}
          disabled={ocupado && pidiendo !== "evaluacion"}
          cargando={pidiendo === "evaluacion"}
          textoCargando="Preparando la reevaluación…"
          icono={<ClipboardCheck aria-hidden className="size-5" />}
        >
          Empezar
          <ArrowRight aria-hidden className="size-5" />
        </Boton>
        <Boton
          variante="secundario"
          onClick={() => posponer.mutate()}
          disabled={ocupado && !posponer.isPending}
          cargando={posponer.isPending}
          textoCargando="Guardando…"
          icono={<BellRing aria-hidden className="size-4" />}
        >
          Recordármelo en una semana
        </Boton>
      </div>
      {otra && (
        <Boton
          variante="sutil"
          tamano="pequeno"
          onClick={() => abrirSesion(otra.tipoSesion)}
          disabled={ocupado && pidiendo !== otra.tipoSesion}
          cargando={pidiendo === otra.tipoSesion}
          textoCargando={textoCargando(otra.tipoSesion)}
          icono={<OtroIcono aria-hidden className="size-4" />}
        >
          {textoOtra(otra, perfil.unidadActual?.titulo)}
        </Boton>
      )}
      {error && (
        <p role="alert" className="text-sm font-semibold text-peligro">
          {mensajeDeError(error)}
        </p>
      )}
    </section>
  );
}

/**
 * El botón principal: continúa la sesión en curso o abre la que toca hoy según la API (la evaluación pendiente,
 * la lección de la unidad actual o una conversación), y lleva al chat. Debajo, la otra opción (lección o
 * conversación) para elegirla a mano. Si toca la reevaluación periódica, en su lugar va el aviso para empezarla o
 * posponerla.
 */
export function BotonSesionDeHoy({
  detalle,
  tamano = "grande",
  conDescripcion = false,
}: {
  detalle: Pick<DetallePerfil, "perfil" | "sesionEnCurso">;
  tamano?: TamanoBoton;
  conDescripcion?: boolean;
}) {
  const router = useRouter();
  const abrir = useAbrirSesion();
  const accion = accionSesionDeHoy(detalle.perfil, detalle.sesionEnCurso);
  const otra = otraSesionDeHoy(detalle.perfil, detalle.sesionEnCurso);
  const tipo = accion.tipo === "abrir" ? accion.tipoSesion : (detalle.sesionEnCurso?.tipo ?? "conversacion");
  const Icono = ICONOS[tipo];
  const OtroIcono = ICONOS[otra?.tipoSesion ?? "conversacion"];

  if (!detalle.sesionEnCurso && tocaReevaluacion(detalle.perfil)) return <AvisoReevaluacion detalle={detalle} otra={otra} />;

  const abrirSesion = (a: AccionAbrir) =>
    abrir.mutate({ perfilId: detalle.perfil.id, tipo: a.tipoSesion }, { onSuccess: ({ sesion }) => router.push(RUTAS.sesion(sesion.id)) });

  const alPulsar = () => {
    if (accion.tipo === "continuar") router.push(RUTAS.sesion(accion.sesionId));
    else abrirSesion(accion);
  };
  const pidiendo = abrir.isPending ? abrir.variables.tipo : null;

  return (
    <div className="flex flex-col items-start gap-2">
      {accion.tipo === "abrir" && accion.tipoSesion !== "evaluacion" && (
        <p className="text-xs font-bold tracking-wide text-tinta-suave uppercase">Sesión de hoy</p>
      )}
      <Boton
        tamano={tamano}
        onClick={alPulsar}
        disabled={abrir.isPending && pidiendo !== tipo}
        cargando={pidiendo === tipo}
        textoCargando={textoCargando(tipo)}
        icono={<Icono aria-hidden className="size-5" />}
      >
        {accion.etiqueta}
        <ArrowRight aria-hidden className="size-5" />
      </Boton>
      {conDescripcion && !abrir.isError && <p className="text-sm text-tinta-suave">{accion.descripcion}</p>}
      {otra && (
        <Boton
          variante="sutil"
          tamano="pequeno"
          onClick={() => abrirSesion(otra)}
          disabled={abrir.isPending && pidiendo !== otra.tipoSesion}
          cargando={pidiendo === otra.tipoSesion}
          textoCargando={textoCargando(otra.tipoSesion)}
          icono={<OtroIcono aria-hidden className="size-4" />}
        >
          {textoOtra(otra, detalle.perfil.unidadActual?.titulo)}
        </Boton>
      )}
      {abrir.isError && (
        <p role="alert" className="text-sm font-semibold text-peligro">
          {mensajeDeError(abrir.error)}
        </p>
      )}
    </div>
  );
}
