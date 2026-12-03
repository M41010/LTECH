"use client";

import { ArrowLeft, PartyPopper, SearchCheck } from "lucide-react";
import Link from "next/link";
import { useRef, useState, type KeyboardEvent } from "react";
import { useDetallePerfil, useErroresPerfil, useIdiomas } from "@/cliente/consultas";
import { nombreIdioma } from "@/cliente/formato";
import { RUTAS } from "@/cliente/navegacion";
import type { EstadoError } from "@/lib/tipos";
import { Cargando, ErrorCarga, Hueco, Vacio } from "../Estados";
import { FichaError } from "../FichaError";
import { Pagina } from "../MarcoApp";

const PESTANAS: { estado: EstadoError; titulo: string }[] = [
  { estado: "activo", titulo: "Activos" },
  { estado: "superado", titulo: "Superados" },
];

export function PantallaErrores({ perfilId }: { perfilId: string }) {
  const [pestana, setPestana] = useState<EstadoError>("activo");
  const perfil = useDetallePerfil(perfilId);
  const idiomas = useIdiomas();
  // Las dos listas a la vez: así las pestañas enseñan cuántos hay en cada una.
  const listas = { activo: useErroresPerfil(perfilId, "activo"), superado: useErroresPerfil(perfilId, "superado") };
  const botones = useRef<Record<EstadoError, HTMLButtonElement | null>>({ activo: null, superado: null });
  const codigo = perfil.data?.perfil.idioma;
  const categorias = idiomas.data?.find((i) => i.codigo === codigo)?.categoriasError;
  const lista = listas[pestana];

  // Pestañas accesibles: flechas izquierda/derecha, Inicio y Fin (patrón de WAI-ARIA).
  const alTeclear = (evento: KeyboardEvent) => {
    const i = PESTANAS.findIndex((p) => p.estado === pestana);
    let siguiente: number | null = null;
    if (evento.key === "ArrowRight") siguiente = (i + 1) % PESTANAS.length;
    else if (evento.key === "ArrowLeft") siguiente = (i - 1 + PESTANAS.length) % PESTANAS.length;
    else if (evento.key === "Home") siguiente = 0;
    else if (evento.key === "End") siguiente = PESTANAS.length - 1;
    if (siguiente === null) return;
    evento.preventDefault();
    const estado = PESTANAS[siguiente].estado;
    setPestana(estado);
    botones.current[estado]?.focus();
  };

  return (
    <Pagina estrecha>
      <header className="flex flex-col gap-3">
        <Link href={RUTAS.perfil(perfilId)} className="inline-flex min-h-11 items-center gap-1.5 self-start rounded-md text-sm text-tinta-suave hover:text-tinta">
          <ArrowLeft aria-hidden className="size-4" />
          {codigo ? nombreIdioma(codigo, idiomas.data) : "Tu idioma"}
        </Link>
        <h1 className="titulo text-4xl sm:text-5xl">Tus errores</h1>
        <p className="max-w-xl text-lg leading-relaxed text-tinta-suave">
          Los que se repiten, de más a menos visto. Un error pasa a superado cuando lleva varias sesiones sin aparecer.
        </p>
      </header>

      <div className="flex flex-col gap-6">
        <div role="tablist" aria-label="Estado de los errores" className="flex gap-1 self-start rounded-xl bg-hundido p-1" onKeyDown={alTeclear}>
          {PESTANAS.map(({ estado, titulo }) => {
            const activa = estado === pestana;
            const cantidad = listas[estado].data?.length;
            return (
              <button
                key={estado}
                ref={(nodo) => {
                  botones.current[estado] = nodo;
                }}
                type="button"
                role="tab"
                id={`pestana-${estado}`}
                aria-selected={activa}
                aria-controls={`panel-${estado}`}
                tabIndex={activa ? 0 : -1}
                onClick={() => setPestana(estado)}
                className={`inline-flex min-h-11 items-center gap-2 rounded-lg px-4 text-sm font-semibold transition-colors ${
                  activa ? "bg-superficie text-tinta shadow-sm" : "text-tinta-suave hover:text-tinta"
                }`}
              >
                {titulo}
                {cantidad !== undefined && (
                  <span className={`rounded-full px-2 text-xs tabular-nums ${activa ? "bg-acento-suave text-acento-tinta" : "bg-superficie/60"}`}>
                    {cantidad}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div role="tabpanel" id={`panel-${pestana}`} aria-labelledby={`pestana-${pestana}`} tabIndex={0} className="outline-offset-4">
          {lista.isPending ? (
            <Cargando etiqueta="Cargando los errores…">
              <div className="flex flex-col gap-4">
                <Hueco className="h-36" />
                <Hueco className="h-36" />
              </div>
            </Cargando>
          ) : lista.isError ? (
            <ErrorCarga error={lista.error} reintentar={() => lista.refetch()} />
          ) : lista.data.length === 0 ? (
            pestana === "activo" ? (
              <Vacio icono={<SearchCheck aria-hidden className="size-6" />} titulo="Ningún error activo">
                Cuando el tutor detecte errores en tus sesiones, aparecerán aquí con su corrección.
              </Vacio>
            ) : (
              <Vacio icono={<PartyPopper aria-hidden className="size-6" />} titulo="Aún no has superado ninguno">
                Un error se supera cuando pasa varias sesiones sin aparecer. Todo llegará.
              </Vacio>
            )
          ) : (
            <ul className="flex flex-col gap-4">
              {lista.data.map((error) => (
                <li key={error.id}>
                  <FichaError error={error} categorias={categorias} lang={codigo} />
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Pagina>
  );
}
