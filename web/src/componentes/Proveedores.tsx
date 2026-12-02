"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { ErrorApi } from "@/cliente/api";

/**
 * Reintenta solo lo que puede arreglarse solo (sin conexión, 502, 503…). Un 4xx no cambia por
 * repetirlo: la sesión caducada, los datos no válidos o lo que no existe se muestran a la primera.
 */
export function debeReintentar(intentos: number, error: unknown): boolean {
  if (intentos >= 2) return false;
  if (error instanceof ErrorApi) return error.estado === 0 || error.estado >= 500;
  return true;
}

function crearCliente(): QueryClient {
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

export function Proveedores({ children }: { children: ReactNode }) {
  // Un cliente por pestaña (y no uno global): en el servidor no se comparte caché entre peticiones.
  const [cliente] = useState(crearCliente);
  return <QueryClientProvider client={cliente}>{children}</QueryClientProvider>;
}
