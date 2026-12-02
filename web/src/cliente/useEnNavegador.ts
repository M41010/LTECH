"use client";

import { useSyncExternalStore } from "react";

const sinSuscripcion = () => () => {};

/**
 * `false` al pintar en el servidor y en la hidratación; `true` después. Para lo que depende del navegador
 * (la hora local, el tamaño de la ventana) sin que choque el HTML del servidor con el del cliente.
 */
export function useEnNavegador(): boolean {
  return useSyncExternalStore(
    sinSuscripcion,
    () => true,
    () => false,
  );
}
