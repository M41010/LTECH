import type { Metadata } from "next";
import { PantallaCuenta } from "@/componentes/pantallas/PantallaCuenta";

export const metadata: Metadata = { title: "Tu cuenta" };

export default function PaginaCuenta() {
  return <PantallaCuenta />;
}
