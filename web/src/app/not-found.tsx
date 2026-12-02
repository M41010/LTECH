import type { Metadata } from "next";
import { EnlaceBoton } from "@/componentes/Boton";

export const metadata: Metadata = { title: "No encontrado" };

export default function NoEncontrado() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col items-start justify-center gap-5 px-6 py-16">
      <p className="cifra text-7xl text-acento-tinta">404</p>
      <h1 className="titulo text-4xl">Esta página no existe</h1>
      <p className="text-lg leading-relaxed text-tinta-suave">
        Puede que el enlace esté mal escrito o que lo que buscabas se haya borrado.
      </p>
      <EnlaceBoton href="/">Ir al inicio</EnlaceBoton>
    </main>
  );
}
