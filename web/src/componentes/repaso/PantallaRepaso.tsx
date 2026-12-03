"use client";

import { ArrowLeft, BookOpen, Eye, PartyPopper, Repeat, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode, type Ref } from "react";
import { ErrorApi } from "@/cliente/api";
import { type RespuestaPendientes, useDetallePerfil, useIdiomas, useRepasarTarjeta, useTarjetasPendientes } from "@/cliente/consultas";
import { NOMBRES_ESTADO_TARJETA, nombreIdioma, plural } from "@/cliente/formato";
import { RUTAS } from "@/cliente/navegacion";
import {
  accionDeTecla,
  accionTrasError,
  type EstadoRepaso,
  estadoInicialRepaso,
  formatearIntervalo,
  intervalosPorNota,
  reducirRepaso,
  repasadas,
  tarjetaActual,
} from "@/cliente/repaso";
import { NOMBRES_NOTA, NOTAS, type Nota } from "@/lib/fsrs";
import type { TarjetaVocabulario } from "@/lib/tipos";
import { Boton, EnlaceBoton } from "../Boton";
import { Etiqueta } from "../Correccion";
import { Cargando, ErrorCarga, Hueco, mensajeDeError, Vacio } from "../Estados";
import { Pagina } from "../MarcoApp";

/** Color del nombre de cada nota: de «no me acordaba» a «facilísimo». */
const TONO_NOTA: Record<Nota, string> = {
  1: "text-peligro",
  2: "text-aviso",
  3: "text-acento-tinta",
  4: "text-exito",
};

function Tecla({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex min-w-6 items-center justify-center rounded border border-linea-fuerte bg-fondo px-1.5 font-sans text-xs font-semibold text-tinta-suave">
      {children}
    </kbd>
  );
}

function Progreso({ hechas, total }: { hechas: number; total: number }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-tinta-suave tabular-nums" aria-live="polite">
        Tarjeta {Math.min(hechas + 1, total)} de {total}
      </p>
      <div
        role="progressbar"
        aria-label="Progreso del repaso"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={hechas}
        className="h-1.5 overflow-hidden rounded-full bg-hundido"
      >
        <div className="h-full rounded-full bg-acento transition-[width] duration-300" style={{ width: `${total ? (hechas / total) * 100 : 0}%` }} />
      </div>
    </div>
  );
}

function Tarjeta({
  tarjeta,
  conRespuesta,
  lang,
  refContenedor,
}: {
  tarjeta: TarjetaVocabulario;
  conRespuesta: boolean;
  lang: string | undefined;
  refContenedor: Ref<HTMLElement>;
}) {
  return (
    <article
      ref={refContenedor}
      tabIndex={-1}
      aria-label={`Tarjeta: ${tarjeta.expresion}`}
      className="flex min-h-72 flex-col items-center justify-center gap-6 rounded-2xl border border-linea bg-superficie px-6 py-10 text-center outline-none sm:px-10"
    >
      <Etiqueta tono={tarjeta.estado === "nueva" ? "acento" : tarjeta.estado === "reaprendiendo" ? "aviso" : "neutro"}>
        {NOMBRES_ESTADO_TARJETA[tarjeta.estado]}
      </Etiqueta>
      <p lang={lang} className="titulo text-4xl leading-tight break-words sm:text-5xl">
        {tarjeta.expresion}
      </p>
      {conRespuesta && (
        <div className="flex w-full flex-col items-center gap-3 border-t border-linea pt-6">
          <p className="text-xl font-semibold">{tarjeta.traduccion}</p>
          {tarjeta.ejemplo && (
            <p lang={lang} className="max-w-prose text-lg leading-relaxed text-tinta-suave italic">
              {tarjeta.ejemplo}
            </p>
          )}
        </div>
      )}
    </article>
  );
}

function BotonesNota({
  estado,
  intervalos,
  alContestar,
}: {
  estado: EstadoRepaso;
  intervalos: Record<Nota, number> | null;
  alContestar: (nota: Nota) => void;
}) {
  const enviando = estado.fase === "enviando";
  return (
    <div role="group" aria-label="¿Cómo de bien la recordabas?" className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
      {NOTAS.map((nota) => {
        const intervalo = intervalos ? formatearIntervalo(intervalos[nota]) : "";
        const esta = enviando && estado.nota === nota;
        return (
          <button
            key={nota}
            type="button"
            onClick={() => alContestar(nota)}
            disabled={enviando}
            aria-busy={esta || undefined}
            aria-keyshortcuts={String(nota)}
            aria-label={`${NOMBRES_NOTA[nota]}${intervalo ? `: vuelve en ${intervalo}` : ""} (tecla ${nota})`}
            className="flex min-h-20 flex-col items-center justify-center gap-1 rounded-xl border border-linea-fuerte bg-superficie px-3 py-3 transition-colors hover:border-tinta-suave hover:bg-hundido disabled:cursor-not-allowed disabled:opacity-60"
          >
            <span className={`font-semibold ${TONO_NOTA[nota]}`}>{esta ? "Guardando…" : NOMBRES_NOTA[nota]}</span>
            <span className="text-sm text-tinta-suave tabular-nums">{intervalo || " "}</span>
            <Tecla>{nota}</Tecla>
          </button>
        );
      })}
    </div>
  );
}

function Fin({
  estado,
  perfilId,
  pendientes,
  alSeguir,
  cargandoMas,
}: {
  estado: EstadoRepaso;
  perfilId: string;
  pendientes: number | undefined;
  alSeguir: () => void;
  cargandoMas: boolean;
}) {
  const hechas = repasadas(estado);
  const titulo = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    titulo.current?.focus();
  }, []);
  return (
    <section aria-labelledby="fin-repaso" className="flex flex-col items-start gap-6 rounded-2xl border border-linea bg-superficie p-8 sm:p-10">
      <PartyPopper aria-hidden className="size-10 text-acento" strokeWidth={1.5} />
      <div className="flex flex-col gap-2">
        <h2 id="fin-repaso" ref={titulo} tabIndex={-1} className="titulo text-3xl outline-none">
          Repaso terminado
        </h2>
        <p className="text-lg leading-relaxed text-tinta-suave">
          {hechas === 0 ? "No has repasado ninguna tarjeta." : `Has repasado ${plural(hechas, "tarjeta")}.`}
          {estado.omitidas > 0 && ` ${plural(estado.omitidas, "tarjeta se había", "tarjetas se habían")} borrado y no se ha contado.`}
        </p>
      </div>
      {hechas > 0 && (
        <dl className="grid w-full grid-cols-2 gap-3 sm:grid-cols-4">
          {NOTAS.map((nota) => (
            <div key={nota} className="flex flex-col gap-1 rounded-xl bg-hundido px-4 py-3">
              <dt className={`text-sm font-semibold ${TONO_NOTA[nota]}`}>{NOMBRES_NOTA[nota]}</dt>
              <dd className="cifra text-3xl">{estado.recuento[nota]}</dd>
            </div>
          ))}
        </dl>
      )}
      {estado.recuento[1] > 0 && (
        <p className="text-tinta-suave">Las que marcaste «Otra vez» vuelven dentro de unos minutos.</p>
      )}
      <div className="flex flex-wrap gap-3">
        {pendientes !== undefined && pendientes > 0 && (
          <Boton onClick={alSeguir} cargando={cargandoMas} textoCargando="Cargando…" icono={<Repeat aria-hidden className="size-4" />}>
            Seguir repasando ({pendientes})
          </Boton>
        )}
        <EnlaceBoton href={RUTAS.inicio} variante={pendientes ? "secundario" : "primario"}>
          Volver al inicio
        </EnlaceBoton>
        <EnlaceBoton href={RUTAS.vocabulario(perfilId)} variante="sutil" icono={<BookOpen aria-hidden className="size-4" />}>
          Ver tu vocabulario
        </EnlaceBoton>
      </div>
    </section>
  );
}

/** ¿El foco está en un sitio que ya usa el teclado (campo de texto, diálogo) o en un botón o enlace? */
function dondeEstaElFoco(destino: EventTarget | null): { enCampo: boolean; enControl: boolean } {
  const elemento = destino instanceof Element ? destino : null;
  return {
    enCampo: Boolean(elemento?.closest("input, textarea, select, [contenteditable='true'], dialog")),
    enControl: Boolean(elemento?.closest("button, a, summary")),
  };
}

function Volver({ perfilId }: { perfilId: string }) {
  const detalle = useDetallePerfil(perfilId);
  const idiomas = useIdiomas();
  const codigo = detalle.data?.perfil.idioma;
  return (
    <Link href={RUTAS.perfil(perfilId)} className="inline-flex min-h-11 items-center gap-1.5 self-start rounded-md text-sm text-tinta-suave hover:text-tinta">
      <ArrowLeft aria-hidden className="size-4" />
      {codigo ? nombreIdioma(codigo, idiomas.data) : "Tu idioma"}
    </Link>
  );
}

/**
 * Una sesión de repaso con la tanda que recibe al montarse. Aunque la consulta de pendientes se vuelva a pedir,
 * la sesión en curso no cambia: solo «Seguir repasando» trae otra tanda.
 */
function SesionRepaso({
  perfilId,
  tanda,
  pedirPendientes,
}: {
  perfilId: string;
  tanda: TarjetaVocabulario[];
  pedirPendientes: () => Promise<{ data?: RespuestaPendientes }>;
}) {
  const detalle = useDetallePerfil(perfilId);
  const { mutate: enviarRepaso } = useRepasarTarjeta(perfilId);
  const [estado, despachar] = useReducer(reducirRepaso, tanda, estadoInicialRepaso);
  const [quedan, setQuedan] = useState<number | undefined>(undefined);
  const [cargandoMas, setCargandoMas] = useState(false);
  const refTarjeta = useRef<HTMLElement>(null);
  const tarjeta = tarjetaActual(estado);
  const lang = detalle.data?.perfil.idioma;
  const conRespuesta = estado.fase !== "pregunta";

  // Al terminar, se pregunta cuántas quedan (para «Seguir repasando»).
  useEffect(() => {
    if (estado.fase !== "fin") return;
    let vigente = true;
    void pedirPendientes().then(({ data }) => {
      if (vigente) setQuedan(data?.total ?? 0);
    });
    return () => {
      vigente = false;
    };
  }, [estado.fase, pedirPendientes]);

  // El foco va a la tarjeta al pasar a otra y al ver la respuesta: el lector de pantalla la lee y las teclas siguen funcionando.
  useEffect(() => {
    if (tarjeta) refTarjeta.current?.focus();
  }, [tarjeta, conRespuesta]);

  // Los intervalos se calculan con la hora de cuando se enseña la respuesta.
  const intervalos = useMemo(() => (tarjeta && conRespuesta ? intervalosPorNota(tarjeta, new Date()) : null), [tarjeta, conRespuesta]);

  const contestar = useCallback(
    (nota: Nota) => {
      if (!tarjeta || (estado.fase !== "respuesta" && estado.fase !== "fallo")) return;
      despachar({ tipo: "enviar", nota });
      enviarRepaso(
        { tarjeta, nota },
        {
          onSuccess: () => despachar({ tipo: "repasada" }),
          onError: (error) =>
            despachar(
              error instanceof ErrorApi
                ? accionTrasError(error.codigo, error.estado, error.mensaje)
                : { tipo: "fallo", mensaje: mensajeDeError(error) },
            ),
        },
      );
    },
    [tarjeta, estado.fase, enviarRepaso],
  );

  useEffect(() => {
    const alTeclear = (evento: KeyboardEvent) => {
      if (evento.defaultPrevented || evento.repeat) return;
      const accion = accionDeTecla(estado.fase, {
        tecla: evento.key,
        modificadores: evento.ctrlKey || evento.altKey || evento.metaKey,
        ...dondeEstaElFoco(evento.target),
      });
      if (!accion) return;
      evento.preventDefault();
      if (accion.tipo === "mostrar") despachar({ tipo: "mostrar" });
      else contestar(accion.nota);
    };
    window.addEventListener("keydown", alTeclear);
    return () => window.removeEventListener("keydown", alTeclear);
  }, [estado.fase, contestar]);

  const seguir = async () => {
    setCargandoMas(true);
    const { data } = await pedirPendientes();
    setCargandoMas(false);
    if (data) {
      setQuedan(undefined);
      despachar({ tipo: "empezar", cola: data.tarjetas });
    }
  };

  if (estado.cola.length === 0) {
    return (
      <Vacio icono={<PartyPopper aria-hidden className="size-6" />} titulo="Nada que repasar ahora">
        <p>Tu vocabulario está al día. Las expresiones nuevas de cada sesión aparecerán aquí cuando toque repasarlas.</p>
        <div className="mt-4 flex flex-wrap gap-3">
          <EnlaceBoton href={RUTAS.inicio} variante="secundario">
            Volver al inicio
          </EnlaceBoton>
          <EnlaceBoton href={RUTAS.vocabulario(perfilId)} variante="sutil" icono={<BookOpen aria-hidden className="size-4" />}>
            Ver tu vocabulario
          </EnlaceBoton>
        </div>
      </Vacio>
    );
  }

  if (estado.fase === "fin" || !tarjeta) {
    return <Fin estado={estado} perfilId={perfilId} pendientes={quedan} alSeguir={() => void seguir()} cargandoMas={cargandoMas} />;
  }

  return (
    <div className="flex flex-col gap-6">
      <Progreso hechas={estado.indice} total={estado.cola.length} />
      <Tarjeta tarjeta={tarjeta} conRespuesta={conRespuesta} lang={lang} refContenedor={refTarjeta} />
      {estado.fase === "fallo" && estado.fallo && (
        <div role="alert" className="flex flex-col items-start gap-3 rounded-xl border border-peligro/40 bg-peligro-suave p-4">
          <p className="leading-relaxed">
            <span className="font-semibold text-peligro">No se ha guardado el repaso. </span>
            {estado.fallo}
          </p>
          {estado.nota !== null && (
            <Boton
              variante="secundario"
              tamano="pequeno"
              onClick={() => estado.nota !== null && contestar(estado.nota)}
              icono={<RotateCcw aria-hidden className="size-4" />}
            >
              Reintentar con «{NOMBRES_NOTA[estado.nota]}»
            </Boton>
          )}
        </div>
      )}
      {estado.fase === "pregunta" ? (
        <div className="flex flex-col items-center gap-2">
          <Boton
            tamano="grande"
            className="w-full sm:w-auto"
            onClick={() => despachar({ tipo: "mostrar" })}
            aria-keyshortcuts="Space"
            icono={<Eye aria-hidden className="size-5" />}
          >
            Mostrar respuesta
          </Boton>
          <p className="text-sm text-tinta-suave">
            O pulsa <Tecla>Espacio</Tecla>
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <BotonesNota estado={estado} intervalos={intervalos} alContestar={contestar} />
          <p className="text-center text-sm text-tinta-suave">
            ¿Cómo de bien la recordabas? Teclas <Tecla>1</Tecla>–<Tecla>4</Tecla>
          </p>
        </div>
      )}
    </div>
  );
}

export function PantallaRepaso({ perfilId }: { perfilId: string }) {
  const pendientes = useTarjetasPendientes(perfilId);
  const { refetch } = pendientes;
  const pedirPendientes = useCallback(() => refetch(), [refetch]);

  let contenido: ReactNode;
  if (pendientes.data) {
    // La sesión copia la tanda al montarse (useReducer): si la consulta se vuelve a pedir, no cambia.
    contenido = <SesionRepaso perfilId={perfilId} tanda={pendientes.data.tarjetas} pedirPendientes={pedirPendientes} />;
  } else if (pendientes.isError) {
    contenido = <ErrorCarga titulo="No se han podido cargar las tarjetas" error={pendientes.error} reintentar={() => pendientes.refetch()} />;
  } else {
    contenido = (
      <Cargando etiqueta="Cargando las tarjetas…">
        <div className="flex flex-col gap-6">
          <Hueco className="h-2" />
          <Hueco className="h-72 rounded-2xl" />
          <Hueco className="h-13" />
        </div>
      </Cargando>
    );
  }

  return (
    <Pagina estrecha>
      <header className="flex flex-col gap-3">
        <Volver perfilId={perfilId} />
        <h1 className="titulo text-4xl sm:text-5xl">Repaso</h1>
      </header>
      {contenido}
    </Pagina>
  );
}
