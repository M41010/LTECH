import { Mic } from "lucide-react";
import { DESCRIPCIONES_NIVEL, indiceNivel, NOMBRES_DESTREZA } from "@/lib/mcer";
import { DESTREZAS, NIVELES_MCER, type Destreza, type NivelMcer, type Niveles } from "@/lib/tipos";

/** Las orales no se evalúan hasta la fase 2 (voz). */
const ORALES: ReadonlySet<Destreza> = new Set(["comprension_oral", "expresion_oral"]);

/** Las escritas primero (son las que se trabajan ahora) y las orales al final. */
const ORDEN: Destreza[] = [...DESTREZAS.filter((d) => !ORALES.has(d)), ...DESTREZAS.filter((d) => ORALES.has(d))];

function textoNivel(destreza: Destreza, nivel: NivelMcer | null): string {
  if (nivel) return nivel;
  return ORALES.has(destreza) ? "pendiente de voz" : "sin evaluar";
}

/** Seis marcas (A1…C2) llenas hasta el nivel. Decorativa: el nivel se lee en texto al lado. */
function Escala({ nivel, oral, compacto }: { nivel: NivelMcer | null; oral: boolean; compacto: boolean }) {
  const hasta = nivel ? indiceNivel(nivel) : -1;
  return (
    <span aria-hidden className="flex gap-1">
      {NIVELES_MCER.map((n, i) => (
        <span
          key={n}
          className={[
            compacto ? "h-2 w-4 rounded-full" : "h-2 w-5 rounded-full sm:w-6",
            i <= hasta ? "bg-acento" : oral ? "border border-dashed border-linea-fuerte" : "bg-hundido",
          ].join(" ")}
        />
      ))}
    </span>
  );
}

/** Nivel por destreza, como lista de definiciones (se lee bien con lector de pantalla). */
export function NivelesPorDestreza({ niveles, compacto = false }: { niveles: Niveles; compacto?: boolean }) {
  return (
    <dl className={`grid ${compacto ? "gap-2" : "gap-3"}`}>
      {ORDEN.map((destreza) => {
        const nivel = niveles[destreza];
        const oral = ORALES.has(destreza);
        return (
          <div key={destreza} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 sm:grid-cols-[minmax(0,11rem)_auto_minmax(0,1fr)]">
            <dt className={`text-sm ${nivel ? "text-tinta" : "text-tinta-suave"}`}>{NOMBRES_DESTREZA[destreza]}</dt>
            <dd className="col-start-2 row-start-1 text-right sm:col-start-3 sm:text-left">
              {nivel ? (
                <span className="cifra text-lg">{nivel}</span>
              ) : (
                <span className="inline-flex items-center gap-1 text-sm whitespace-nowrap text-tinta-suave">
                  {oral && <Mic aria-hidden className="size-3.5" />}
                  {textoNivel(destreza, nivel)}
                </span>
              )}
            </dd>
            <dd className="col-span-2 sm:col-span-1 sm:col-start-2 sm:row-start-1">
              <Escala nivel={nivel} oral={oral} compacto={compacto} />
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/** El nivel global, grande, con su nombre del MCER. */
export function NivelGlobal({ nivel, tamano = "grande" }: { nivel: NivelMcer | null; tamano?: "grande" | "enorme" }) {
  if (!nivel) {
    return (
      <div className="flex flex-col">
        <span className={`cifra text-tinta-suave ${tamano === "enorme" ? "text-7xl" : "text-5xl"}`}>—</span>
        <span className="mt-2 text-sm text-tinta-suave">Sin evaluar todavía</span>
      </div>
    );
  }
  return (
    <div className="flex flex-col">
      <span className={`cifra text-acento-tinta ${tamano === "enorme" ? "text-8xl" : "text-6xl"}`}>
        <span className="sr-only">Nivel global </span>
        {nivel}
      </span>
      <span className="mt-2 text-sm text-tinta-suave">{DESCRIPCIONES_NIVEL[nivel].nombre}</span>
    </div>
  );
}
