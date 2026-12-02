import type { Metadata } from "next";
import { PantallaRepaso } from "@/componentes/repaso/PantallaRepaso";

export const metadata: Metadata = { title: "Repaso" };

export default async function PaginaRepaso({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PantallaRepaso perfilId={id} />;
}
