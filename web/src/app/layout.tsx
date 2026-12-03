import type { Metadata, Viewport } from "next";
import { Atkinson_Hyperlegible, Newsreader } from "next/font/google";
import type { ReactNode } from "react";
import { Proveedores } from "@/componentes/Proveedores";
import "./globals.css";

// Diseñada para leerse bien con baja visión y para distinguir letras parecidas (l, I, 1; O, 0): útil
// cuando se aprende a escribir en otro idioma. Next.js la sirve desde la propia web (sin Google en el
// navegador). Solo tiene 400 y 700: las clases font-semibold caen en la negrita.
const fuenteTexto = Atkinson_Hyperlegible({
  subsets: ["latin", "latin-ext"],
  weight: ["400", "700"],
  style: ["normal", "italic"],
  variable: "--fuente-texto",
  display: "swap",
});

// Para títulos y cifras grandes (los niveles: «B2»). Una serifa de lectura con eje óptico, que da el tono
// de cuaderno y de libro de texto; el texto corrido sigue en Atkinson, que es la que se lee mejor.
const fuenteTitulos = Newsreader({
  subsets: ["latin", "latin-ext"],
  weight: "variable",
  style: ["normal", "italic"],
  axes: ["opsz"],
  variable: "--fuente-titulos",
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: "LTECH", template: "%s · LTECH" },
  description: "Tutor de idiomas con IA: conversación diaria, nivel MCER, errores recurrentes y vocabulario con repaso espaciado.",
  robots: { index: false, follow: false },
};

// `resizes-content`: en Android, el teclado en pantalla encoge la página (no solo lo que se ve), así la caja del
// chat, pegada abajo, queda siempre encima del teclado. En iOS ya pasa con `position: sticky` y las unidades `dvh`.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  interactiveWidget: "resizes-content",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7f6f2" },
    { media: "(prefers-color-scheme: dark)", color: "#141517" },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es" className={`${fuenteTexto.variable} ${fuenteTitulos.variable}`}>
      <body className="min-h-dvh bg-fondo text-tinta antialiased">
        <Proveedores>{children}</Proveedores>
      </body>
    </html>
  );
}
