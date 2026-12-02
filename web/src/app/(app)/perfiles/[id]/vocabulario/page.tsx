import type { Metadata } from "next";
import { PantallaVocabulario } from "@/componentes/pantallas/PantallaVocabulario";

export const metadata: Metadata = { title: "Tu vocabulario" };

export default async function PaginaVocabulario({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PantallaVocabulario perfilId={id} />;
}
