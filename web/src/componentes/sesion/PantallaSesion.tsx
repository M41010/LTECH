"use client";

import { ArrowDown, ArrowLeft, FileText, Flag } from "lucide-react";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { estaRespondiendo, puedeEnviar } from "@/cliente/chat";
import { useDetallePerfil, useIdiomas, useSesion, type DetalleSesion } from "@/cliente/consultas";
import { fechaLarga, NOMBRES_TIPO_SESION, nombreIdioma } from "@/cliente/formato";
import { RUTAS } from "@/cliente/navegacion";
import { textoPlano } from "@/lib/enfasis";
import { Boton, EnlaceBoton } from "../Boton";
import { DialogoFinalizar } from "../DialogoFinalizar";
import { Cargando, ErrorCarga, Hueco } from "../Estados";
import { Conversacion } from "./Conversacion";
import { Redactor } from "./Redactor";
import { useAutoscroll } from "./useAutoscroll";
import { useChat } from "./useChat";

export function PantallaSesion({ sesionId }: { sesionId: string }) {
  const sesion = useSesion(sesionId);

  if (sesion.isPending) {
    return (
      <Cargando etiqueta="Cargando la sesión…">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-8 sm:px-6">
          <Hueco className="h-8 w-48" />
          <Hueco className="h-24 w-4/5" />
          <Hueco className="ml-auto h-16 w-3/5" />
          <Hueco className="h-20 w-4/5" />
        </div>
      </Cargando>
    );
  }
  if (sesion.isError) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
        <ErrorCarga titulo="No se ha podido abrir la sesión" error={sesion.error} reintentar={() => sesion.refetch()}>
          <Link href={RUTAS.inicio} className="font-semibold text-acento-tinta underline underline-offset-4">
            Volver al inicio
          </Link>
        </ErrorCarga>
      </div>
    );
  }
  return <Chat datos={sesion.data} />;
}

function Chat({ datos }: { datos: DetalleSesion }) {
  const { sesion } = datos;
  const perfil = useDetallePerfil(sesion.perfilId);
  const idiomas = useIdiomas();
  const codigoIdioma = perfil.data?.perfil.idioma ?? "";
  const lang = codigoIdioma || "es";
  const { estado, enviar, descartar } = useChat(sesion.id, datos.mensajes);
  const [texto, setTexto] = useState("");
  const [terminando, setTerminando] = useState(false);
  const caja = useRef<HTMLTextAreaElement>(null);
  const abierta = sesion.estado === "en_curso";
  const evaluacion = sesion.tipo === "evaluacion";
  const leccion = sesion.tipo === "leccion";
  const respondiendo = estaRespondiendo(estado);

  const contenidoVisible = useMemo(
    () => [estado.mensajes.length, estado.pendiente, estado.respuesta, estado.fase],
    [estado.mensajes.length, estado.pendiente, estado.respuesta, estado.fase],
  );
  const scroll = useAutoscroll(contenidoVisible);

  const mandar = (contenido: string) => {
    void enviar(contenido);
    scroll.irAlFinal();
  };

  const alEnviar = () => {
    if (!puedeEnviar(estado, texto)) return;
    mandar(texto.trim());
    setTexto("");
  };

  // Para el lector de pantalla: el turno del tutor se anuncia entero al terminar, no trozo a trozo.
  const ultimo = estado.mensajes[estado.mensajes.length - 1];
  const anuncio = respondiendo
    ? "El tutor está escribiendo…"
    : ultimo?.rol === "tutor"
      ? `El tutor dice: ${textoPlano(ultimo.contenido)}`
      : "";

  const titulo = `${evaluacion ? "Evaluación" : NOMBRES_TIPO_SESION[sesion.tipo]} de ${
    codigoIdioma ? nombreIdioma(codigoIdioma, idiomas.data).toLowerCase() : "…"
  }`;
  const escritoPorLaPersona = estado.mensajes.some((m) => m.rol === "usuario") || estado.pendiente !== null;

  return (
    <div className="flex flex-1 flex-col">
      {/* Barra de la sesión: pegada arriba al desplazarse. */}
      <div className="sticky top-0 z-10 border-b border-linea bg-fondo/95 backdrop-blur supports-[backdrop-filter]:bg-fondo/80">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <Link
              href={RUTAS.perfil(sesion.perfilId)}
              aria-label="Volver al idioma"
              className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg text-tinta-suave hover:bg-hundido hover:text-tinta"
            >
              <ArrowLeft aria-hidden className="size-5" />
            </Link>
            <div className="min-w-0">
              <h1 className="titulo truncate text-xl sm:text-2xl">{titulo}</h1>
              <p className="truncate text-xs text-tinta-suave">
                {abierta
                  ? evaluacion
                    ? "El tutor está valorando tu nivel"
                    : leccion
                      ? "Lee la lección y practícala con el tutor"
                      : "En curso"
                  : `Terminada · ${fechaLarga(sesion.iniciadaEn)}`}
              </p>
            </div>
          </div>
          {abierta && (
            <Boton
              variante="secundario"
              tamano="pequeno"
              onClick={() => setTerminando(true)}
              disabled={respondiendo}
              icono={<Flag aria-hidden className="size-4" />}
            >
              {evaluacion ? "Terminar evaluación" : "Terminar sesión"}
            </Boton>
          )}
        </div>
      </div>

      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 pt-8 sm:px-6">
        {evaluacion && abierta && estado.mensajes.length <= 1 && (
          <p className="mb-8 rounded-xl bg-acento-suave px-4 py-3 text-sm leading-relaxed text-acento-tinta">
            Esto es una conversación normal: responde con naturalidad, sin diccionario. Cuando hayáis hablado un rato,
            pulsa «Terminar evaluación» y verás tu nivel por destrezas.
          </p>
        )}
        {leccion && abierta && estado.mensajes.length <= 1 && (
          <p className="mb-8 rounded-xl bg-acento-suave px-4 py-3 text-sm leading-relaxed text-acento-tinta">
            Lee la lección y contesta aquí a los ejercicios: el tutor los corrige y después hacéis el diálogo. Las
            soluciones están plegadas debajo de los ejercicios. Al terminar, el resumen te dirá si pasas a la siguiente
            unidad.
          </p>
        )}

        <Conversacion
          estado={estado}
          lang={lang}
          alReenviar={abierta ? mandar : undefined}
          alEditar={(contenido) => {
            descartar();
            setTexto(contenido);
            caja.current?.focus();
          }}
        />

        <p role="status" className="sr-only">
          {anuncio}
        </p>

        <div className="flex-1" />

        {abierta ? (
          <div className="sticky bottom-0 -mx-4 mt-8 bg-linear-to-t from-fondo from-70% to-transparent px-4 pt-6 pb-4 sm:-mx-6 sm:px-6">
            {scroll.hayNuevo && (
              <div className="pointer-events-none absolute inset-x-0 -top-6 flex justify-center">
                <button
                  type="button"
                  onClick={() => scroll.irAlFinal(true)}
                  className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-linea-fuerte bg-superficie px-3.5 py-1.5 text-sm font-semibold shadow-md hover:bg-hundido"
                >
                  <ArrowDown aria-hidden className="size-4" />
                  Ir al final
                </button>
              </div>
            )}
            <Redactor
              ref={caja}
              valor={texto}
              alCambiar={setTexto}
              alEnviar={alEnviar}
              puedeEnviar={puedeEnviar(estado, texto)}
              ocupado={respondiendo}
              lang={lang}
            />
          </div>
        ) : (
          <div className="my-10 flex flex-col items-start gap-3 rounded-xl border border-linea bg-superficie p-5 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-tinta-suave">Esta sesión ya ha terminado: solo se puede leer.</p>
            <EnlaceBoton href={RUTAS.resumen(sesion.id)} icono={<FileText aria-hidden className="size-4" />}>
              {evaluacion ? "Ver tu nivel" : "Ver el resumen"}
            </EnlaceBoton>
          </div>
        )}
      </div>

      <DialogoFinalizar
        sesionId={sesion.id}
        tipo={sesion.tipo}
        abierto={terminando}
        alCerrar={() => setTerminando(false)}
        sinMensajes={!escritoPorLaPersona}
      />
    </div>
  );
}
