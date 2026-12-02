import type { ReactNode } from "react";
import { MarcoApp } from "@/componentes/MarcoApp";

/** Páginas con sesión: si la API responde 401, `Proveedores` lleva a «Entrar» y luego vuelve aquí. */
export default function LayoutApp({ children }: { children: ReactNode }) {
  return <MarcoApp>{children}</MarcoApp>;
}
