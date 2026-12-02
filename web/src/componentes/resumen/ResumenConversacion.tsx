import { BookPlus, Mic, PartyPopper, Sparkles, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { NOMBRES_GRAVEDAD, nombreCategoria, patronLegible } from "@/cliente/formato";
import type { Analisis, CategoriaError, ErrorRegistrado, GravedadError } from "@/lib/tipos";
import { Correccion, Etiqueta } from "../Correccion";
import { Enfasis } from "../Enfasis";
import { TareaManana } from "../TareaManana";

const TONO_GRAVEDAD: Record<GravedadError, "neutro" | "aviso" | "peligro"> = {
  menor: "neutro",
  repetido: "aviso",
  cambia_sentido: "peligro",
};

export function Seccion({
  titulo,
  icono,
  cuenta,
  children,
}: {
  titulo: string;
  icono: ReactNode;
  cuenta?: number;
  children: ReactNode;
}) {
  const id = `seccion-${titulo.toLowerCase().replace(/[^a-z0-9áéíóúñ]+/g, "-")}`;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4">
      <h2 id={id} className="flex items-center gap-2.5 border-b border-linea pb-2 text-sm font-bold tracking-wide text-tinta-suave uppercase">
        <span className="text-acento" aria-hidden>
          {icono}
        </span>
        {titulo}
        {cuenta !== undefined && <span className="ml-auto font-normal tabular-nums">{cuenta}</span>}
      </h2>
      {children}
    </section>
  );
}

/**
 * El análisis de una conversación, de arriba abajo por orden de utilidad: qué ha pasado, qué hacer mañana,
 * lo que va bien, lo que hay que corregir, lo nuevo y lo superado. Sin estado ni datos: se prueba con un
 * análisis de ejemplo.
 */
export function ResumenConversacion({
  analisis,
  categorias,
  superados = [],
  lang,
}: {
  analisis: Analisis;
  /** Categorías del idioma, para enseñar su nombre en vez de la clave. */
  categorias?: CategoriaError[];
  /** Errores superados del perfil, para enseñar la corrección de los que se superan en esta sesión. */
  superados?: ErrorRegistrado[];
  lang?: string;
}) {
  return (
    <div className="flex flex-col gap-12">
      <p className="titulo text-2xl leading-snug sm:text-[1.75rem]">
        <Enfasis texto={analisis.resumen} />
      </p>

      {analisis.tareaManana && <TareaManana tarea={analisis.tareaManana} />}

      {analisis.erroresSuperados.length > 0 && (
        <Seccion titulo="Errores superados" icono={<PartyPopper className="size-4" />} cuenta={analisis.erroresSuperados.length}>
          <p className="text-tinta-suave">Hace varias sesiones que no los cometes: pasan a superados.</p>
          <ul className="flex flex-col gap-2">
            {analisis.erroresSuperados.map((clave) => {
              const registrado = superados.find((e) => e.clavePatron === clave);
              return (
                <li key={clave} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-xl bg-exito-suave px-4 py-3">
                  <span className="font-semibold text-exito">{patronLegible(clave)}</span>
                  {registrado && (
                    <span lang={lang} className="text-tinta">
                      {registrado.correccion}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </Seccion>
      )}

      {analisis.puntosFuertes.length > 0 && (
        <Seccion titulo="Lo que has hecho bien" icono={<Sparkles className="size-4" />}>
          <ul className="flex flex-col gap-3">
            {analisis.puntosFuertes.map((punto, i) => (
              <li key={i} className="flex gap-3 text-lg leading-relaxed">
                <span aria-hidden className="mt-3 h-px w-4 shrink-0 bg-exito" />
                <span>
                  <Enfasis texto={punto} />
                </span>
              </li>
            ))}
          </ul>
        </Seccion>
      )}

      {(analisis.pronunciacion?.length ?? 0) > 0 && (
        <Seccion titulo="Pronunciación (por voz)" icono={<Mic className="size-4" />}>
          <p className="mb-3 text-sm text-tinta-suave">
            Son pistas, no errores seguros: salen de palabras que el reconocimiento de voz entendió con poca confianza.
          </p>
          <ul className="flex flex-col gap-3">
            {analisis.pronunciacion?.map((nota, i) => (
              <li key={i} className="flex gap-3 text-lg leading-relaxed">
                <span aria-hidden className="mt-3 h-px w-4 shrink-0 bg-aviso" />
                <span>
                  <Enfasis texto={nota} />
                </span>
              </li>
            ))}
          </ul>
        </Seccion>
      )}

      <Seccion titulo="Errores de esta sesión" icono={<TriangleAlert className="size-4" />} cuenta={analisis.errores.length}>
        {analisis.errores.length === 0 ? (
          <p className="text-lg text-tinta-suave">Ni uno. Así da gusto.</p>
        ) : (
          <ul className="flex flex-col gap-4">
            {analisis.errores.map((error, i) => (
              <li key={`${error.clavePatron}-${i}`} className="flex flex-col gap-3 rounded-xl border border-linea bg-superficie p-5">
                <div className="flex flex-wrap items-center gap-2">
                  <Etiqueta>{nombreCategoria(error.categoria, categorias)}</Etiqueta>
                  <Etiqueta tono={TONO_GRAVEDAD[error.gravedad]}>{NOMBRES_GRAVEDAD[error.gravedad]}</Etiqueta>
                  <Etiqueta tono={error.nuevo ? "acento" : "aviso"}>{error.nuevo ? "Nuevo" : "Ya te había pasado"}</Etiqueta>
                </div>
                <div lang={lang}>
                  <Correccion dicho={error.dicho} correccion={error.correccion} />
                </div>
                <p className="leading-relaxed text-tinta-suave">
                  <Enfasis texto={error.explicacion} />
                </p>
              </li>
            ))}
          </ul>
        )}
      </Seccion>

      {analisis.expresionesNuevas.length > 0 && (
        <Seccion titulo="Expresiones nuevas" icono={<BookPlus className="size-4" />} cuenta={analisis.expresionesNuevas.length}>
          <p className="text-tinta-suave">Añadidas a tu vocabulario: volverán en los repasos.</p>
          <dl className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
            {analisis.expresionesNuevas.map((expresion) => (
              <div key={expresion.expresion} className="flex flex-col gap-1 border-l-2 border-acento/50 pl-4">
                <dt lang={lang} className="titulo text-xl">
                  {expresion.expresion}
                </dt>
                <dd className="text-tinta-suave">{expresion.traduccion}</dd>
                <dd lang={lang} className="italic">
                  «{expresion.ejemplo}»
                </dd>
              </div>
            ))}
          </dl>
        </Seccion>
      )}
    </div>
  );
}
