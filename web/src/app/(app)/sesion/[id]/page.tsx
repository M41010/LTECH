import type { Metadata } from "next";
import { PantallaSesion } from "@/componentes/sesion/PantallaSesion";

export const metadata: Metadata = { title: "Sesión" };

export default async function PaginaSesion({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // `key`: al pasar de una sesión a otra, el chat empieza de cero.
  return <PantallaSesion key={id} sesionId={id} />;
}
