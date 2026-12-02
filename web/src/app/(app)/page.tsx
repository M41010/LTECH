import type { Metadata } from "next";
import { PantallaInicio } from "@/componentes/pantallas/PantallaInicio";

export const metadata: Metadata = { title: { absolute: "LTECH" } };

export default function PaginaInicio() {
  return <PantallaInicio />;
}
