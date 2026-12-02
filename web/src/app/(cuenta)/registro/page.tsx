import type { Metadata } from "next";
import { PantallaRegistro } from "@/componentes/cuenta/PantallaRegistro";

export const metadata: Metadata = { title: "Crear cuenta" };

/** `?invitacion=…`: el token del enlace que manda quien administra (ADR 0016). La pantalla lo comprueba con la API. */
export default async function PaginaRegistro({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { invitacion } = await searchParams;
  return <PantallaRegistro invitacion={typeof invitacion === "string" && invitacion ? invitacion : null} />;
}
