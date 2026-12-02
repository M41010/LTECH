"use client";

import { useQueryClient } from "@tanstack/react-query";
import { LogOut } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { useSalir, useYo } from "@/cliente/consultas";
import { RUTAS } from "@/cliente/navegacion";
import { Hueco } from "./Estados";

/** Marca de la web: el nombre en la serifa, con el punto del acento. */
export function Marca() {
  return (
    <span className="titulo text-2xl leading-none">
      ltech<span className="text-acento">.</span>
    </span>
  );
}

/**
 * Marco de las páginas con sesión: cabecera con la marca, quién eres y «Salir». Comprueba la sesión con
 * `GET /api/auth/yo`; si no la hay, el 401 lo recoge `Proveedores` y lleva a «Entrar».
 */
export function MarcoApp({ children }: { children: ReactNode }) {
  const yo = useYo();
  const salir = useSalir();
  const cliente = useQueryClient();
  const router = useRouter();

  const alSalir = () =>
    salir.mutate(undefined, {
      // Aunque falle (p. ej. la sesión ya había caducado), se sale igual en esta pestaña.
      onSettled: () => {
        cliente.clear();
        router.replace(RUTAS.entrar);
      },
    });

  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#contenido"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-superficie focus:px-4 focus:py-2 focus:shadow-lg"
      >
        Saltar al contenido
      </a>
      <header className="border-b border-linea">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link href={RUTAS.inicio} className="rounded-md py-1" aria-label="LTECH, ir al inicio">
            <Marca />
          </Link>
          <div className="flex items-center gap-2 sm:gap-4">
            {yo.data ? (
              <span className="hidden max-w-48 truncate text-sm text-tinta-suave sm:inline">{yo.data.usuario.nombre}</span>
            ) : yo.isPending ? (
              <Hueco className="hidden h-4 w-24 sm:block" />
            ) : null}
            <button
              type="button"
              onClick={alSalir}
              disabled={salir.isPending}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm font-semibold text-tinta-suave transition-colors hover:bg-hundido hover:text-tinta disabled:opacity-60"
            >
              <LogOut aria-hidden className="size-4" />
              {salir.isPending ? "Saliendo…" : "Salir"}
            </button>
          </div>
        </div>
      </header>
      <main id="contenido" tabIndex={-1} className="flex flex-1 flex-col outline-none">
        {children}
      </main>
    </div>
  );
}

/** Ancho y márgenes de una página normal. */
export function Pagina({ children, estrecha = false }: { children: ReactNode; estrecha?: boolean }) {
  return (
    <div className={`mx-auto flex w-full flex-col gap-10 px-4 py-8 sm:px-6 sm:py-12 ${estrecha ? "max-w-3xl" : "max-w-5xl"}`}>
      {children}
    </div>
  );
}
