"use client";

import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { useCrearPerfil, useIdiomas, usePerfiles } from "@/cliente/consultas";
import { NOMBRES_MODO } from "@/cliente/formato";
import { RUTAS } from "@/cliente/navegacion";
import { MODOS, type Modo } from "@/lib/tipos";
import { Boton, EnlaceBoton } from "../Boton";
import { Cargando, ErrorCarga, Hueco, mensajeDeError } from "../Estados";
import { Pagina } from "../MarcoApp";

/** Opción de un grupo de radios con aspecto de tarjeta. El radio es real (teclado y lector de pantalla). */
function Opcion({
  nombre,
  valor,
  marcada,
  desactivada = false,
  alCambiar,
  children,
}: {
  nombre: string;
  valor: string;
  marcada: boolean;
  desactivada?: boolean;
  alCambiar: (valor: string) => void;
  children: ReactNode;
}) {
  return (
    <label
      className={[
        "relative flex cursor-pointer gap-3 rounded-xl border bg-superficie p-4 transition-colors",
        "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-acento",
        marcada ? "border-acento ring-1 ring-acento" : "border-linea hover:border-linea-fuerte",
        desactivada ? "cursor-not-allowed opacity-60" : "",
      ].join(" ")}
    >
      <input
        type="radio"
        name={nombre}
        value={valor}
        checked={marcada}
        disabled={desactivada}
        onChange={() => alCambiar(valor)}
        className="sr-only"
      />
      <span
        aria-hidden
        className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border ${
          marcada ? "border-acento bg-acento text-sobre-acento" : "border-borde-control"
        }`}
      >
        {marcada && <Check className="size-3.5" strokeWidth={3} />}
      </span>
      <span className="flex flex-col gap-1">{children}</span>
    </label>
  );
}

export function PantallaNuevoPerfil() {
  const router = useRouter();
  const idiomas = useIdiomas();
  const perfiles = usePerfiles();
  const crear = useCrearPerfil();
  const [idiomaElegido, setIdiomaElegido] = useState<string | null>(null);
  // `null`: el modo por defecto del idioma; se guarda solo si la persona lo cambia.
  const [modoElegido, setModoElegido] = useState<Modo | null>(null);

  const yaTiene = new Set(perfiles.data?.map((p) => p.idioma));
  const disponibles = idiomas.data?.filter((i) => !yaTiene.has(i.codigo)) ?? [];
  const idioma = idiomas.data?.find((i) => i.codigo === idiomaElegido) ?? disponibles[0] ?? null;
  const modo = modoElegido ?? idioma?.modoPorDefecto ?? "perfeccionamiento";

  const alEnviar = (evento: FormEvent) => {
    evento.preventDefault();
    if (!idioma) return;
    crear.mutate(
      { idioma: idioma.codigo, modo },
      { onSuccess: ({ sesion }) => router.push(RUTAS.sesion(sesion.id)) },
    );
  };

  const cargando = idiomas.isPending || perfiles.isPending;
  const error = idiomas.error ?? perfiles.error;

  return (
    <Pagina estrecha>
      <div className="flex flex-col gap-3">
        <Link href={RUTAS.inicio} className="inline-flex min-h-11 items-center gap-1.5 self-start rounded-md text-sm text-tinta-suave hover:text-tinta">
          <ArrowLeft aria-hidden className="size-4" />
          Inicio
        </Link>
        <h1 className="titulo text-4xl sm:text-5xl">Nuevo idioma</h1>
        <p className="max-w-xl text-lg leading-relaxed text-tinta-suave">
          Elige qué quieres practicar. Empezarás con una conversación de evaluación para que el tutor sepa tu nivel.
        </p>
      </div>

      {cargando ? (
        <Cargando etiqueta="Cargando los idiomas…">
          <div className="grid gap-3 sm:grid-cols-2">
            {[0, 1, 2, 3].map((i) => (
              <Hueco key={i} className="h-20" />
            ))}
          </div>
        </Cargando>
      ) : error ? (
        <ErrorCarga
          error={error}
          reintentar={() => {
            void idiomas.refetch();
            void perfiles.refetch();
          }}
        />
      ) : disponibles.length === 0 ? (
        <div className="flex flex-col items-start gap-4 rounded-xl border border-linea bg-superficie p-6">
          <p className="leading-relaxed">Ya tienes todos los idiomas disponibles. ¡No está mal!</p>
          <EnlaceBoton href={RUTAS.inicio} variante="secundario">
            Volver al inicio
          </EnlaceBoton>
        </div>
      ) : (
        <form onSubmit={alEnviar} className="flex flex-col gap-10">
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-3 text-sm font-bold tracking-wide text-tinta-suave uppercase">1 · Idioma</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {(idiomas.data ?? []).map((i) => {
                const lotiene = yaTiene.has(i.codigo);
                return (
                  <Opcion
                    key={i.codigo}
                    nombre="idioma"
                    valor={i.codigo}
                    marcada={idioma?.codigo === i.codigo}
                    desactivada={lotiene}
                    alCambiar={(valor) => {
                      setIdiomaElegido(valor);
                      setModoElegido(null);
                    }}
                  >
                    <span className="titulo text-xl">{i.nombre}</span>
                    <span className="text-sm text-tinta-suave">
                      {lotiene ? "Ya lo tienes" : <span lang={i.codigo}>{i.nombreNativo}</span>}
                    </span>
                  </Opcion>
                );
              })}
            </div>
          </fieldset>

          <fieldset className="flex flex-col gap-3">
            <legend className="mb-3 text-sm font-bold tracking-wide text-tinta-suave uppercase">2 · Cómo quieres trabajarlo</legend>
            <div className="grid gap-3">
              {MODOS.map((m) => (
                <Opcion key={m} nombre="modo" valor={m} marcada={modo === m} alCambiar={(valor) => setModoElegido(valor as Modo)}>
                  <span className="font-semibold">
                    {NOMBRES_MODO[m].nombre}
                    {idioma?.modoPorDefecto === m && (
                      <span className="ml-2 text-sm font-normal text-tinta-suave">(el recomendado para {idioma.nombre.toLowerCase()})</span>
                    )}
                  </span>
                  <span className="text-sm leading-relaxed text-tinta-suave">{NOMBRES_MODO[m].descripcion}</span>
                </Opcion>
              ))}
            </div>
          </fieldset>

          <div className="flex flex-col items-start gap-3">
            {crear.isError && (
              <p role="alert" className="font-semibold text-peligro">
                {mensajeDeError(crear.error)}
              </p>
            )}
            <Boton type="submit" tamano="grande" cargando={crear.isPending} textoCargando="Preparando tu evaluación…" disabled={!idioma}>
              Empezar la evaluación
              <ArrowRight aria-hidden className="size-5" />
            </Boton>
          </div>
        </form>
      )}
    </Pagina>
  );
}
