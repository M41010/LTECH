import type { Metadata } from "next";
import { PantallaEntrar } from "@/componentes/cuenta/PantallaEntrar";

export const metadata: Metadata = { title: "Entrar" };

/** `?volver=/sesion/…`: a dónde ir tras entrar (se valida en `destinoTrasEntrar`). */
export default async function PaginaEntrar({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { volver } = await searchParams;
  return <PantallaEntrar volver={typeof volver === "string" ? volver : null} />;
}
