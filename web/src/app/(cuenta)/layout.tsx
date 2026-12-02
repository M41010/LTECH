import type { ReactNode } from "react";
import { MarcoCuenta } from "@/componentes/cuenta/MarcoCuenta";

export default function LayoutCuenta({ children }: { children: ReactNode }) {
  return <MarcoCuenta>{children}</MarcoCuenta>;
}
