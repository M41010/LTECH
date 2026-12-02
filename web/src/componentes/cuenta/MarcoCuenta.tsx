import type { ReactNode } from "react";
import { Marca } from "../MarcoApp";

const PUNTOS = [
  "Una conversación al día, a tu nivel.",
  "Se acuerda de los errores que repites hasta que los superas.",
  "Las expresiones nuevas vuelven justo antes de que las olvides.",
];

/**
 * Marco de «Entrar» y «Crear cuenta»: a la izquierda (o arriba en móvil) qué es LTECH; a la derecha el
 * formulario.
 */
export function MarcoCuenta({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <aside className="flex flex-col justify-between gap-8 border-b border-linea bg-hundido px-6 py-8 sm:px-10 lg:border-r lg:border-b-0 lg:py-12">
        <Marca />
        <div className="flex max-w-md flex-col gap-6">
          <p className="titulo text-3xl leading-tight sm:text-4xl lg:text-5xl">
            Un tutor de idiomas que <em className="text-acento-tinta">se acuerda</em> de ti.
          </p>
          <ul className="hidden flex-col gap-3 text-tinta-suave sm:flex">
            {PUNTOS.map((punto) => (
              <li key={punto} className="flex gap-3 leading-relaxed">
                <span aria-hidden className="mt-2.5 h-px w-4 shrink-0 bg-acento" />
                {punto}
              </li>
            ))}
          </ul>
        </div>
        <p className="hidden text-sm text-tinta-suave lg:block">Inglés, italiano, francés y alemán.</p>
      </aside>
      <main className="flex items-start justify-center px-4 py-10 sm:px-6 lg:items-center lg:py-12">
        <div className="w-full max-w-md">{children}</div>
      </main>
    </div>
  );
}
