import { NotebookPen } from "lucide-react";
import { Enfasis } from "./Enfasis";

/** La tarea para mañana: lo único de la pantalla con el color de subrayador. */
export function TareaManana({ tarea, titulo = "Tarea para mañana", pie }: { tarea: string; titulo?: string; pie?: string }) {
  return (
    <section aria-label={titulo} className="rounded-xl bg-resalte px-5 py-4 text-resalte-tinta">
      <h3 className="flex items-center gap-2 text-sm font-bold tracking-wide uppercase">
        <NotebookPen aria-hidden className="size-4" />
        {titulo}
      </h3>
      <p className="mt-2 text-lg leading-relaxed text-tinta">
        <Enfasis texto={tarea} />
      </p>
      {pie && <p className="mt-2 text-sm">{pie}</p>}
    </section>
  );
}
