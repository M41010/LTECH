import type { Metadata } from "next";
import { PantallaErrores } from "@/componentes/pantallas/PantallaErrores";

export const metadata: Metadata = { title: "Tus errores" };

export default async function PaginaErrores({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PantallaErrores perfilId={id} />;
}
