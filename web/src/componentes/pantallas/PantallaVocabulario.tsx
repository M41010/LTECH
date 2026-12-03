"use client";

import { ArrowLeft, ChevronLeft, ChevronRight, Repeat, Search, Trash2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { TARJETAS_POR_PAGINA, useBorrarTarjeta, useDetallePerfil, useIdiomas, useTarjetas } from "@/cliente/consultas";
import { fechaLarga, fechaRelativa, NOMBRES_ESTADO_TARJETA, nombreIdioma, plural } from "@/cliente/formato";
import { RUTAS } from "@/cliente/navegacion";
import type { TarjetaVocabulario } from "@/lib/tipos";
import { Boton, EnlaceBoton } from "../Boton";
import { Campo } from "../Campo";
import { Etiqueta } from "../Correccion";
import { AccionesDialogo, Dialogo } from "../Dialogo";
import { Cargando, ErrorCarga, Hueco, mensajeDeError, Vacio } from "../Estados";
import { Pagina } from "../MarcoApp";

/** Espera a que se deje de escribir antes de buscar. */
const ESPERA_BUSQUEDA_MS = 300;

function useRetardado(valor: string, ms: number): string {
  const [retardado, setRetardado] = useState(valor);
  useEffect(() => {
    const temporizador = window.setTimeout(() => setRetardado(valor), ms);
    return () => window.clearTimeout(temporizador);
  }, [valor, ms]);
  return retardado;
}

function cuandoToca(tarjeta: TarjetaVocabulario, ahora: number): string {
  if (Date.parse(tarjeta.vence) <= ahora) return "Toca repasarla";
  return `Próximo repaso: ${fechaRelativa(tarjeta.vence)}`;
}

function FilaTarjeta({
  tarjeta,
  lang,
  ahora,
  alBorrar,
}: {
  tarjeta: TarjetaVocabulario;
  lang: string | undefined;
  ahora: number;
  alBorrar: (tarjeta: TarjetaVocabulario) => void;
}) {
  return (
    <li className="flex items-start gap-4 rounded-xl border border-linea bg-superficie p-5">
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <p lang={lang} className="text-lg font-semibold break-words">
          {tarjeta.expresion}
        </p>
        <p>{tarjeta.traduccion}</p>
        {tarjeta.ejemplo && (
          <p lang={lang} className="leading-relaxed text-tinta-suave italic">
            {tarjeta.ejemplo}
          </p>
        )}
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-tinta-suave">
          <Etiqueta tono={tarjeta.estado === "nueva" ? "acento" : tarjeta.estado === "reaprendiendo" ? "aviso" : "neutro"}>
            {NOMBRES_ESTADO_TARJETA[tarjeta.estado]}
          </Etiqueta>
          <span>{cuandoToca(tarjeta, ahora)}</span>
          {tarjeta.repeticiones > 0 && <span>{plural(tarjeta.repeticiones, "repaso")}</span>}
        </div>
      </div>
      <button
        type="button"
        onClick={() => alBorrar(tarjeta)}
        aria-label={`Borrar «${tarjeta.expresion}»`}
        className="-mt-2 -mr-2 inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-tinta-suave transition hover:bg-peligro-suave hover:text-peligro"
      >
        <Trash2 aria-hidden className="size-4" />
      </button>
    </li>
  );
}

export function PantallaVocabulario({ perfilId }: { perfilId: string }) {
  const detalle = useDetallePerfil(perfilId);
  const idiomas = useIdiomas();
  const [texto, setTexto] = useState("");
  const [pagina, setPagina] = useState(1);
  const busqueda = useRetardado(texto.trim(), ESPERA_BUSQUEDA_MS);
  const lista = useTarjetas(perfilId, busqueda, pagina);
  const borrar = useBorrarTarjeta(perfilId);
  const [aBorrar, setABorrar] = useState<TarjetaVocabulario | null>(null);
  // La hora con la que se dice si toca repasar: la de la última respuesta de la lista.
  const ahora = lista.dataUpdatedAt || 0;
  const codigo = detalle.data?.perfil.idioma;
  const pendientes = detalle.data?.vocabularioPendiente ?? 0;
  const paginas = lista.data ? Math.max(1, Math.ceil(lista.data.total / TARJETAS_POR_PAGINA)) : 1;

  // Si se borra la última de una página (o la búsqueda deja menos páginas), a la última que exista.
  const ultimaPagina = lista.data && !lista.isPlaceholderData ? paginas : null;
  if (ultimaPagina !== null && pagina > ultimaPagina) setPagina(ultimaPagina);

  const buscar = (valor: string) => {
    setTexto(valor);
    setPagina(1);
  };

  const cerrar = () => {
    borrar.reset();
    setABorrar(null);
  };

  return (
    <Pagina estrecha>
      <header className="flex flex-col gap-3">
        <Link href={RUTAS.perfil(perfilId)} className="inline-flex min-h-11 items-center gap-1.5 self-start rounded-md text-sm text-tinta-suave hover:text-tinta">
          <ArrowLeft aria-hidden className="size-4" />
          {codigo ? nombreIdioma(codigo, idiomas.data) : "Tu idioma"}
        </Link>
        <h1 className="titulo text-4xl sm:text-5xl">Tu vocabulario</h1>
        <p className="max-w-xl text-lg leading-relaxed text-tinta-suave">
          Las expresiones que han salido en tus sesiones, por orden alfabético. Si alguna no te sirve, bórrala y no
          volverá a salir en el repaso.
        </p>
        {pendientes > 0 && (
          <EnlaceBoton href={RUTAS.repaso(perfilId)} className="mt-2 self-start" icono={<Repeat aria-hidden className="size-4" />}>
            Repasar ({pendientes})
          </EnlaceBoton>
        )}
      </header>

      <div className="flex flex-col gap-6">
        <div role="search">
          <Campo
            etiqueta="Buscar"
            type="search"
            value={texto}
            onChange={(evento) => buscar(evento.target.value)}
            placeholder="Expresión o traducción"
            maxLength={200}
            autoComplete="off"
            ayuda={
              <span className="inline-flex items-center gap-1.5" aria-live="polite">
                <Search aria-hidden className="size-3.5" />
                {lista.data
                  ? busqueda
                    ? `${plural(lista.data.total, "resultado")} para «${busqueda}»`
                    : plural(lista.data.total, "expresión", "expresiones")
                  : "Busca en la expresión y en la traducción."}
              </span>
            }
          />
        </div>

        {lista.isPending ? (
          <Cargando etiqueta="Cargando tu vocabulario…">
            <div className="flex flex-col gap-3">
              {[0, 1, 2].map((i) => (
                <Hueco key={i} className="h-28" />
              ))}
            </div>
          </Cargando>
        ) : lista.isError ? (
          <ErrorCarga titulo="No se ha podido cargar tu vocabulario" error={lista.error} reintentar={() => lista.refetch()} />
        ) : lista.data.tarjetas.length === 0 ? (
          busqueda ? (
            <Vacio titulo="Nada coincide con la búsqueda">Prueba con otra palabra o con parte de la traducción.</Vacio>
          ) : (
            <Vacio titulo="Todavía no hay vocabulario">
              Al terminar una conversación, el tutor guarda aquí las expresiones nuevas que hayan salido.
            </Vacio>
          )
        ) : (
          <>
            <ul className={`flex flex-col gap-3 transition-opacity ${lista.isPlaceholderData ? "opacity-60" : ""}`} aria-busy={lista.isPlaceholderData || undefined}>
              {lista.data.tarjetas.map((tarjeta) => (
                <FilaTarjeta key={tarjeta.id} tarjeta={tarjeta} lang={codigo} ahora={ahora} alBorrar={setABorrar} />
              ))}
            </ul>
            {paginas > 1 && (
              <nav aria-label="Páginas del vocabulario" className="flex items-center justify-between gap-3">
                <Boton
                  variante="secundario"
                  tamano="pequeno"
                  disabled={pagina <= 1}
                  onClick={() => setPagina((p) => Math.max(1, p - 1))}
                  icono={<ChevronLeft aria-hidden className="size-4" />}
                >
                  Anterior
                </Boton>
                <p className="text-sm text-tinta-suave tabular-nums" aria-live="polite">
                  Página {pagina} de {paginas}
                </p>
                <Boton variante="secundario" tamano="pequeno" disabled={pagina >= paginas} onClick={() => setPagina((p) => p + 1)}>
                  Siguiente
                  <ChevronRight aria-hidden className="size-4" />
                </Boton>
              </nav>
            )}
          </>
        )}
      </div>

      <Dialogo
        abierto={aBorrar !== null}
        alCerrar={cerrar}
        rol="alertdialog"
        titulo="¿Borrar esta expresión?"
        descripcion={
          aBorrar && (
            <>
              <span className="block">
                Se borrará «<span lang={codigo}>{aBorrar.expresion}</span>» con su historial de repasos
                {aBorrar.ultimoRepaso ? ` (el último, el ${fechaLarga(aBorrar.ultimoRepaso)})` : ""}. No se puede deshacer.
              </span>
              <span className="mt-2 block">Si vuelve a salir en una sesión, se guardará otra vez como nueva.</span>
            </>
          )
        }
      >
        {borrar.isError && (
          <p role="alert" className="font-semibold text-peligro">
            {mensajeDeError(borrar.error)}
          </p>
        )}
        <AccionesDialogo>
          <Boton variante="secundario" onClick={cerrar} autoFocus>
            Cancelar
          </Boton>
          <Boton
            variante="peligro"
            cargando={borrar.isPending}
            textoCargando="Borrando…"
            icono={<Trash2 aria-hidden className="size-4" />}
            onClick={() => aBorrar && borrar.mutate(aBorrar, { onSuccess: cerrar })}
          >
            Borrar la expresión
          </Boton>
        </AccionesDialogo>
      </Dialogo>
    </Pagina>
  );
}
