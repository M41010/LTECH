"use client";

import { ArrowDown, ArrowLeft, CircleAlert, FileText, Flag, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useMemo, useRef, useState } from "react";
import { type DatosVoz, estaRespondiendo, puedeEnviar } from "@/cliente/chat";
import { useCapacidades, useDetallePerfil, useIdiomas, useSesion, type DetalleSesion } from "@/cliente/consultas";
import { anadirDictado, dudosasPresentes } from "@/cliente/voz";
import type { Mensaje, PalabraDudosa, Transcripcion } from "@/lib/tipos";
import { fechaLarga, NOMBRES_TIPO_SESION, nombreIdioma } from "@/cliente/formato";
import { RUTAS } from "@/cliente/navegacion";
import { textoPlano } from "@/lib/enfasis";
import { Boton, EnlaceBoton } from "../Boton";
import { DialogoFinalizar } from "../DialogoFinalizar";
import { Cargando, ErrorCarga, Hueco } from "../Estados";
import { BotonMicrofono, InterruptorLectura } from "./ControlesVoz";
import { Conversacion } from "./Conversacion";
import { useGrabadora, usePreferenciaLectura, useReproductor } from "./useVoz";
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
  const abierta = sesion.estado === "en_curso";
  // Voz (ADR 0013): solo si la instalación la tiene y el servicio responde.
  const capacidades = useCapacidades();
  const hayVoz = capacidades.data?.voz === true;
  const { estado: lectura, reproductor } = useReproductor(sesion.id);
  const [leerEnVozAlta, setLeerEnVozAlta] = usePreferenciaLectura();
  const leerAlTerminar = hayVoz && leerEnVozAlta;
  const alResponder = useCallback(
    (mensaje: Mensaje) => {
      if (leerAlTerminar) void reproductor.reproducir(mensaje.id);
    },
    [leerAlTerminar, reproductor],
  );
  const { estado, enviar, descartar } = useChat(sesion.id, datos.mensajes, alResponder);
  const [texto, setTexto] = useState("");
  /** Palabras dudosas de lo dictado en la caja; `null` si lo que hay se ha escrito a mano. */
  const [dudosas, setDudosas] = useState<PalabraDudosa[] | null>(null);
  const [terminando, setTerminando] = useState(false);
  const caja = useRef<HTMLTextAreaElement>(null);
  const grabadora = useGrabadora(
    sesion.id,
    useCallback((transcripcion: Transcripcion) => {
      setTexto((anterior) => anadirDictado(anterior, transcripcion.texto));
      setDudosas((anteriores) => [...(anteriores ?? []), ...transcripcion.palabrasDudosas]);
      caja.current?.focus();
    }, []),
  );
  const evaluacion = sesion.tipo === "evaluacion";
  const leccion = sesion.tipo === "leccion";
  const respondiendo = estaRespondiendo(estado);

  const contenidoVisible = useMemo(
    () => [estado.mensajes.length, estado.pendiente, estado.respuesta, estado.fase],
    [estado.mensajes.length, estado.pendiente, estado.respuesta, estado.fase],
  );
  const scroll = useAutoscroll(contenidoVisible);

  const mandar = (contenido: string, voz: DatosVoz | null = null) => {
    void enviar(contenido, voz);
    scroll.irAlFinal();
  };

  const alEnviar = () => {
    if (!puedeEnviar(estado, texto)) return;
    const contenido = texto.trim();
    // Lo dictado va como mensaje por voz, con las palabras dudosas que sigan en el texto tras revisarlo.
    mandar(contenido, dudosas ? { palabrasDudosas: dudosasPresentes(contenido, dudosas) } : null);
    setTexto("");
    setDudosas(null);
  };

  const alCambiarTexto = (valor: string) => {
    setTexto(valor);
    // Si se borra todo, lo siguiente ya no viene de la voz.
    if (!valor.trim()) setDudosas(null);
  };

  const alPulsarMicrofono = () => {
    // Que no se grabe la voz del tutor.
    reproductor.parar();
    grabadora.alternar();
  };

  const avisoVoz = grabadora.estado.error ?? lectura.error;
  const anuncioVoz =
    grabadora.estado.fase === "grabando"
      ? "Grabando. Pulsa otra vez el micrófono para terminar."
      : grabadora.estado.fase === "transcribiendo"
        ? "Transcribiendo lo que has dicho…"
        : "";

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
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-2 py-2 pr-4 pl-2 sm:gap-3 sm:py-3 sm:pr-6 sm:pl-4">
          <div className="flex min-w-0 items-center gap-1 sm:gap-2">
            <Link
              href={RUTAS.perfil(sesion.perfilId)}
              aria-label="Volver al idioma"
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-tinta-suave hover:bg-hundido hover:text-tinta"
            >
              <ArrowLeft aria-hidden className="size-5" />
            </Link>
            <div className="min-w-0">
              <h1 className="titulo truncate text-lg sm:text-2xl">{titulo}</h1>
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
              className="shrink-0"
            >
              {/* En móvil, «Terminar» a secas para que quepa el título; el nombre accesible sigue completo. */}
              Terminar <span className="sr-only sm:not-sr-only">{evaluacion ? "evaluación" : "sesión"}</span>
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
          alReenviar={abierta ? (contenido) => mandar(contenido, estado.pendienteVoz) : undefined}
          alEditar={(contenido) => {
            setDudosas(estado.pendienteVoz?.palabrasDudosas ?? null);
            descartar();
            setTexto(contenido);
            caja.current?.focus();
          }}
          escuchar={hayVoz ? { estado: lectura, alternar: (id) => void reproductor.alternar(id) } : undefined}
        />

        <p role="status" className="sr-only">
          {anuncio}
        </p>
        <p role="status" className="sr-only">
          {anuncioVoz}
        </p>

        <div className="flex-1" />

        {abierta ? (
          <div className="sticky bottom-0 -mx-4 mt-8 bg-linear-to-t from-fondo from-70% to-transparent px-4 pt-6 pb-4 sm:-mx-6 sm:px-6">
            {scroll.hayNuevo && (
              <div className="pointer-events-none absolute inset-x-0 -top-6 flex justify-center">
                <button
                  type="button"
                  onClick={() => scroll.irAlFinal(true)}
                  className="pointer-events-auto inline-flex min-h-11 items-center gap-1.5 rounded-full border border-linea-fuerte bg-superficie px-4 text-sm font-semibold shadow-md hover:bg-hundido"
                >
                  <ArrowDown aria-hidden className="size-4" />
                  Ir al final
                </button>
              </div>
            )}
            {avisoVoz && (
              <div role="alert" className="mb-2 flex items-start gap-2 rounded-xl border border-peligro/40 bg-peligro-suave px-3 py-2 text-sm text-tinta">
                <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-peligro" />
                <p className="flex-1">{avisoVoz}</p>
                <button
                  type="button"
                  onClick={() => {
                    grabadora.limpiarError();
                    reproductor.limpiarError();
                  }}
                  aria-label="Cerrar el aviso"
                  className="-my-2 -mr-2 inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-tinta-suave hover:bg-hundido hover:text-tinta"
                >
                  <X aria-hidden className="size-4" />
                </button>
              </div>
            )}
            <Redactor
              ref={caja}
              valor={texto}
              alCambiar={alCambiarTexto}
              alEnviar={alEnviar}
              puedeEnviar={puedeEnviar(estado, texto)}
              ocupado={respondiendo}
              lang={lang}
              dudosas={dudosas ?? undefined}
              accesorio={
                hayVoz ? <BotonMicrofono estado={grabadora.estado} segundos={grabadora.segundos} alPulsar={alPulsarMicrofono} /> : undefined
              }
              pie={hayVoz ? <InterruptorLectura activo={leerEnVozAlta} alCambiar={setLeerEnVozAlta} /> : undefined}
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
