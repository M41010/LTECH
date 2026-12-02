"use client";

import { ArrowRight, ClipboardCheck, MessageCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useAbrirSesion, type DetallePerfil } from "@/cliente/consultas";
import { RUTAS } from "@/cliente/navegacion";
import { accionSesionDeHoy } from "@/cliente/reglas";
import { Boton, type TamanoBoton } from "./Boton";
import { mensajeDeError } from "./Estados";

/**
 * El botón principal: continúa la sesión en curso, abre la evaluación pendiente o una conversación
 * nueva, y lleva al chat.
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
  const esEvaluacion =
    accion.tipo === "abrir" ? accion.tipoSesion === "evaluacion" : detalle.sesionEnCurso?.tipo === "evaluacion";

  const alPulsar = () => {
    if (accion.tipo === "continuar") {
      router.push(RUTAS.sesion(accion.sesionId));
      return;
    }
    abrir.mutate(
      { perfilId: detalle.perfil.id, tipo: accion.tipoSesion },
      { onSuccess: ({ sesion }) => router.push(RUTAS.sesion(sesion.id)) },
    );
  };

  const Icono = esEvaluacion ? ClipboardCheck : MessageCircle;
  return (
    <div className="flex flex-col items-start gap-2">
      <Boton
        tamano={tamano}
        onClick={alPulsar}
        cargando={abrir.isPending}
        textoCargando="Preparando la sesión…"
        icono={<Icono aria-hidden className="size-5" />}
      >
        {accion.etiqueta}
        <ArrowRight aria-hidden className="size-5" />
      </Boton>
      {conDescripcion && !abrir.isError && <p className="text-sm text-tinta-suave">{accion.descripcion}</p>}
      {abrir.isError && (
        <p role="alert" className="text-sm font-semibold text-peligro">
          {mensajeDeError(abrir.error)}
        </p>
      )}
    </div>
  );
}
