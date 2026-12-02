"use client";

import { useRouter } from "next/navigation";
import { useFinalizarSesion } from "@/cliente/consultas";
import { RUTAS } from "@/cliente/navegacion";
import type { TipoSesion } from "@/lib/tipos";
import { Boton } from "./Boton";
import { AccionesDialogo, Dialogo } from "./Dialogo";
import { EsperaAnalisis } from "./EsperaAnalisis";
import { mensajeDeError } from "./Estados";

/**
 * Terminar una sesión (o reintentar su análisis): confirmación propia, espera digna mientras la API
 * analiza y, al acabar, al resumen. Si falla, el error y la opción de reintentar.
 *
 * `confirmar = false` salta la pregunta (reintento desde el resumen: ya se había decidido terminar).
 */
export function DialogoFinalizar({
  sesionId,
  tipo,
  abierto,
  alCerrar,
  confirmar = true,
  sinMensajes = false,
}: {
  sesionId: string;
  tipo: TipoSesion;
  abierto: boolean;
  alCerrar: () => void;
  confirmar?: boolean;
  /** La persona aún no ha escrito nada: se avisa en la confirmación. */
  sinMensajes?: boolean;
}) {
  const router = useRouter();
  const finalizar = useFinalizarSesion(sesionId);
  const evaluacion = tipo === "evaluacion";

  const lanzar = () =>
    finalizar.mutate(undefined, {
      onSuccess: () => router.push(RUTAS.resumen(sesionId)),
    });

  const cerrar = () => {
    finalizar.reset();
    alCerrar();
  };

  if (finalizar.isPending || finalizar.isSuccess) {
    return (
      <Dialogo abierto={abierto} titulo={evaluacion ? "Calculando tu nivel" : "Analizando tu sesión"}>
        <EsperaAnalisis evaluacion={evaluacion} />
      </Dialogo>
    );
  }

  if (finalizar.isError) {
    return (
      <Dialogo
        abierto={abierto}
        alCerrar={cerrar}
        rol="alertdialog"
        titulo="No se ha podido terminar el análisis"
        descripcion={
          <>
            <span className="block">{mensajeDeError(finalizar.error)}</span>
            <span className="mt-2 block">Tu conversación está guardada. Puedes intentarlo otra vez ahora o más tarde.</span>
          </>
        }
      >
        <AccionesDialogo>
          <Boton variante="secundario" onClick={cerrar}>
            Cerrar
          </Boton>
          <Boton onClick={lanzar}>Reintentar</Boton>
        </AccionesDialogo>
      </Dialogo>
    );
  }

  if (!confirmar) {
    return (
      <Dialogo
        abierto={abierto}
        alCerrar={cerrar}
        titulo="¿Reintentar el análisis?"
        descripcion="El tutor volverá a analizar la conversación. Puede tardar hasta un minuto."
      >
        <AccionesDialogo>
          <Boton variante="secundario" onClick={cerrar}>
            Cancelar
          </Boton>
          <Boton onClick={lanzar}>Reintentar el análisis</Boton>
        </AccionesDialogo>
      </Dialogo>
    );
  }

  return (
    <Dialogo
      abierto={abierto}
      alCerrar={cerrar}
      rol="alertdialog"
      titulo={evaluacion ? "¿Terminar la evaluación?" : "¿Terminar la sesión?"}
      descripcion={
        <>
          {sinMensajes && (
            <span className="mb-2 block font-semibold text-aviso">Aún no has escrito nada en esta sesión.</span>
          )}
          {evaluacion
            ? "El tutor valorará la conversación y verás tu nivel en cada destreza. Después ya no podrás seguir escribiendo en esta evaluación."
            : "El tutor analizará la conversación: tus errores, las expresiones nuevas y la tarea para mañana. Después ya no podrás seguir escribiendo en esta sesión."}
        </>
      }
    >
      <AccionesDialogo>
        <Boton variante="secundario" onClick={cerrar} autoFocus>
          Seguir hablando
        </Boton>
        <Boton onClick={lanzar}>{evaluacion ? "Terminar y ver mi nivel" : "Terminar y analizar"}</Boton>
      </AccionesDialogo>
    </Dialogo>
  );
}
