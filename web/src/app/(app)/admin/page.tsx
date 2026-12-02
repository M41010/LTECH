import type { Metadata } from "next";
import { PantallaAdmin } from "@/componentes/pantallas/PantallaAdmin";

export const metadata: Metadata = { title: "Administración" };

/** Solo para cuentas admin: la API decide (403 `solo_admin` para las demás) y la pantalla enseña su mensaje. */
export default function PaginaAdmin() {
  return <PantallaAdmin />;
}
