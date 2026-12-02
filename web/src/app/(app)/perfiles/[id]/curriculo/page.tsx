import type { Metadata } from "next";
import { PantallaCurriculo } from "@/componentes/pantallas/PantallaCurriculo";

export const metadata: Metadata = { title: "Tu currículo" };

export default async function PaginaCurriculo({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PantallaCurriculo perfilId={id} />;
}
