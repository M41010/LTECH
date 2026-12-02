import { ChevronRight } from "lucide-react";
import { partirBloques, type Bloque } from "@/lib/markdown";
import { Enfasis } from "./Enfasis";

function pintar(bloques: Bloque[]) {
  return bloques.map((bloque, i) => {
    switch (bloque.tipo) {
      case "parrafo":
        return (
          <p key={i} className="whitespace-pre-wrap">
            <Enfasis texto={bloque.texto} />
          </p>
        );
      case "titulo": {
        // Dentro de la página ya hay un h1 y un h2: los del tutor empiezan en h3.
        const Etiqueta = bloque.nivel <= 2 ? "h3" : "h4";
        return (
          <Etiqueta key={i} className={bloque.nivel <= 2 ? "titulo pt-2 text-2xl" : "pt-1 font-bold"}>
            <Enfasis texto={bloque.texto} />
          </Etiqueta>
        );
      }
      case "lista": {
        const elementos = bloque.elementos.map((texto, j) => (
          <li key={j} className="pl-1 whitespace-pre-wrap">
            <Enfasis texto={texto} />
          </li>
        ));
        return bloque.ordenada ? (
          <ol key={i} start={bloque.inicio} className="flex list-decimal flex-col gap-1.5 pl-6 marker:text-tinta-suave">
            {elementos}
          </ol>
        ) : (
          <ul key={i} className="flex list-disc flex-col gap-1.5 pl-6 marker:text-tinta-suave">
            {elementos}
          </ul>
        );
      }
      case "plegable":
        return (
          <details key={i} className="group rounded-xl border border-linea bg-superficie">
            <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-4 py-3 font-semibold marker:hidden">
              <ChevronRight aria-hidden className="size-4 text-tinta-suave transition-transform group-open:rotate-90" />
              <Enfasis texto={bloque.resumen} />
            </summary>
            <div className="flex flex-col gap-3 border-t border-linea px-4 py-3">{pintar(bloque.bloques)}</div>
          </details>
        );
    }
  });
}

/**
 * Texto del tutor con el subconjunto seguro de Markdown (`lib/markdown.ts`): párrafos, encabezados, listas, negrita,
 * cursiva y plegables para las soluciones. Todo se pinta con elementos de React: el HTML que venga en el texto se
 * escapa, y no se usa `dangerouslySetInnerHTML`.
 */
export function TextoRico({ texto }: { texto: string }) {
  return <div className="flex flex-col gap-3">{pintar(partirBloques(texto))}</div>;
}
