import type { Metadata } from "next";
import { PantallaRegistro } from "@/componentes/cuenta/PantallaRegistro";

export const metadata: Metadata = { title: "Crear cuenta" };

export default function PaginaRegistro() {
  return <PantallaRegistro />;
}
