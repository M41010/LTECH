import type { Metadata } from "next";
import { PantallaPerfil } from "@/componentes/pantallas/PantallaPerfil";

export const metadata: Metadata = { title: "Tu idioma" };

export default async function PaginaPerfil({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PantallaPerfil perfilId={id} />;
}
