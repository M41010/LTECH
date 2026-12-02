import type { Metadata } from "next";
import { PantallaProgreso } from "@/componentes/pantallas/PantallaProgreso";

export const metadata: Metadata = { title: "Tu progreso" };

export default async function PaginaProgreso({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PantallaProgreso perfilId={id} />;
}
