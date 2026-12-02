import { Fragment } from "react";
import { partirEnfasis, type Segmento } from "@/lib/enfasis";

function pintar(segmentos: Segmento[]) {
  return segmentos.map((segmento, i) => {
    if (segmento.tipo === "texto") return <Fragment key={i}>{segmento.texto}</Fragment>;
    if (segmento.tipo === "cursiva") return <em key={i}>{pintar(segmento.hijos)}</em>;
    return (
      <strong key={i} className="font-bold">
        {pintar(segmento.hijos)}
      </strong>
    );
  });
}

/**
 * Texto con el énfasis simple del tutor (`*cursiva*`, `**negrita**`). Todo lo demás se pinta como texto:
 * React escapa cualquier HTML que venga dentro, y no se usa `dangerouslySetInnerHTML`.
 */
export function Enfasis({ texto }: { texto: string }) {
  return <>{pintar(partirEnfasis(texto))}</>;
}
