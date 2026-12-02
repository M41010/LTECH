import type { Metadata } from "next";
import { PantallaResumen } from "@/componentes/resumen/PantallaResumen";

export const metadata: Metadata = { title: "Resumen" };

export default async function PaginaResumen({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PantallaResumen sesionId={id} />;
}
