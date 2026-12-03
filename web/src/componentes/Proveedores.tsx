"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { ErrorApi, esErrorDeSesion } from "@/cliente/api";
import { estaSaliendo, esRutaPublica, rutaEntrar } from "@/cliente/navegacion";

/**
 * Reintenta solo lo que puede arreglarse solo (sin conexión, 502, 503…). Un 4xx no cambia por
 * repetirlo: la sesión caducada, los datos no válidos o lo que no existe se muestran a la primera.
 */
export function debeReintentar(intentos: number, error: unknown): boolean {
  if (intentos >= 2) return false;
  if (error instanceof ErrorApi) return error.estado === 0 || error.estado >= 500;
  return true;
}

export function crearCliente(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: debeReintentar,
        refetchOnWindowFocus: false,
      },
      // Enviar un mensaje o crear algo no se repite a ciegas.
      mutations: { retry: false },
    },
  });
}

/**
 * Vigila todas las consultas y cambios del cliente: si alguno falla porque no hay sesión (401 que no sea
 * `credenciales_invalidas`), llama a `alPerderSesion`. Así ninguna página tiene que acordarse de hacerlo.
 * Devuelve la función para dejar de vigilar.
 */
export function vigilarSesion(cliente: QueryClient, alPerderSesion: (error: ErrorApi) => void): () => void {
  const revisar = (error: unknown) => {
    if (esErrorDeSesion(error)) alPerderSesion(error as ErrorApi);
  };
  const dejarConsultas = cliente.getQueryCache().subscribe((evento) => {
    if (evento.type === "updated" && evento.action.type === "error") revisar(evento.action.error);
  });
  const dejarCambios = cliente.getMutationCache().subscribe((evento) => {
    if (evento.type === "updated" && evento.action.type === "error") revisar(evento.action.error);
  });
  return () => {
    dejarConsultas();
    dejarCambios();
  };
}

/** La ruta en la que está la persona ahora (con la búsqueda), para volver tras entrar. */
function rutaActual(): string {
  return `${window.location.pathname}${window.location.search}`;
}

/**
 * Para lo que no pasa por TanStack Query (el streaming del chat): si el error es de sesión, lleva a
 * «Entrar» y devuelve `true`.
 */
const ContextoSesion = createContext<(error: unknown) => boolean>(() => false);

export const useComprobarSesion = () => useContext(ContextoSesion);

export function Proveedores({ children }: { children: ReactNode }) {
  const router = useRouter();
  // Un cliente por pestaña (y no uno global): en el servidor no se comparte caché entre peticiones.
  const [cliente] = useState(crearCliente);
  const redirigiendo = useRef(false);

  const irAEntrar = useCallback(() => {
    const actual = rutaActual();
    // En «Entrar» o «Crear cuenta» un 401 es lo esperado; si ya se está yendo, no se repite; y tras «Salir» ya se va a
    // «Entrar» sin `volver`.
    if (esRutaPublica(actual) || redirigiendo.current || estaSaliendo()) return;
    redirigiendo.current = true;
    router.replace(rutaEntrar(actual));
    // Se puede volver a necesitar en cuanto se llegue a «Entrar» y se vuelva a entrar.
    window.setTimeout(() => {
      redirigiendo.current = false;
    }, 1000);
  }, [router]);

  useEffect(() => vigilarSesion(cliente, irAEntrar), [cliente, irAEntrar]);

  const comprobarSesion = useCallback(
    (error: unknown) => {
      if (!esErrorDeSesion(error)) return false;
      irAEntrar();
      return true;
    },
    [irAEntrar],
  );

  return (
    <QueryClientProvider client={cliente}>
      <ContextoSesion.Provider value={comprobarSesion}>{children}</ContextoSesion.Provider>
    </QueryClientProvider>
  );
}
