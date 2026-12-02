import type { Metadata } from "next";
import { PantallaNuevoPerfil } from "@/componentes/pantallas/PantallaNuevoPerfil";

export const metadata: Metadata = { title: "Nuevo idioma" };

export default function PaginaNuevoPerfil() {
  return <PantallaNuevoPerfil />;
}
