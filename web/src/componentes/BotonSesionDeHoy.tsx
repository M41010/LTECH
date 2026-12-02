"use client";

import { ArrowRight, BookOpen, ClipboardCheck, MessageCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useAbrirSesion, type DetallePerfil } from "@/cliente/consultas";
import { RUTAS } from "@/cliente/navegacion";
import { accionSesionDeHoy, otraSesionDeHoy, type AccionAbrir } from "@/cliente/reglas";
import type { TipoSesion } from "@/lib/tipos";
import { Boton, type TamanoBoton } from "./Boton";
import { mensajeDeError } from "./Estados";

const ICONOS: Record<TipoSesion, typeof MessageCircle> = {
  evaluacion: ClipboardCheck,
  leccion: BookOpen,
  conversacion: MessageCircle,
};

/**
 * El botón principal: continúa la sesión en curso o abre la que toca hoy según la API (la evaluación pendiente,
 * la lección de la unidad actual o una conversación), y lleva al chat. Debajo, la otra opción (lección o
 * conversación) para elegirla a mano.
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
        textoCargando={tipo === "leccion" ? "Preparando la lección…" : "Preparando la sesión…"}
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
          textoCargando={otra.tipoSesion === "leccion" ? "Preparando la lección…" : "Preparando la sesión…"}
          icono={<OtroIcono aria-hidden className="size-4" />}
        >
          {otra.tipoSesion === "leccion"
            ? `O haz la lección${detalle.perfil.unidadActual ? `: ${detalle.perfil.unidadActual.titulo}` : ""}`
            : "O haz una conversación libre"}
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
