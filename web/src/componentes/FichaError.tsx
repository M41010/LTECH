import { fechaRelativa, nombreCategoria, patronLegible } from "@/cliente/formato";
import type { CategoriaError, ErrorRegistrado } from "@/lib/tipos";
import { Correccion, Etiqueta } from "./Correccion";
import { Enfasis } from "./Enfasis";

/** Un error registrado del perfil: cuántas veces, de qué tipo, un ejemplo y su corrección. */
export function FichaError({
  error,
  categorias,
  lang,
}: {
  error: ErrorRegistrado;
  categorias?: CategoriaError[];
  lang?: string;
}) {
  const superado = error.estado === "superado";
  return (
    <article className="grid gap-4 rounded-xl border border-linea bg-superficie p-5 sm:grid-cols-[4.5rem_minmax(0,1fr)] sm:gap-6">
      <div className="flex items-baseline gap-2 sm:flex-col sm:items-start sm:gap-0">
        <span className={`cifra text-4xl ${superado ? "text-exito" : "text-tinta"}`}>{error.vecesVisto}</span>
        <span className="text-xs text-tinta-suave">{error.vecesVisto === 1 ? "vez" : "veces"}</span>
      </div>
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Etiqueta>{nombreCategoria(error.categoria, categorias)}</Etiqueta>
          <span className="text-sm text-tinta-suave">{patronLegible(error.clavePatron)}</span>
        </div>
        <div lang={lang}>
          <Correccion dicho={error.dicho} correccion={error.correccion} />
        </div>
        <p className="leading-relaxed text-tinta-suave">
          <Enfasis texto={error.explicacion} />
        </p>
        <p className="text-xs text-tinta-suave">
          Primera vez: {fechaRelativa(error.primeraVez)} · Última: {fechaRelativa(error.ultimaVez)}
          {superado && " · Superado"}
        </p>
      </div>
    </article>
  );
}
