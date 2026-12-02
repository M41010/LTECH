/**
 * La misma identidad que la web (`web/src/app/globals.css`): papel cálido, tinta casi negra, un acento azul petróleo
 * y el «resalte» de subrayador solo para la tarea. Atkinson Hyperlegible para el texto y Newsreader para los títulos.
 * Los colores de cada modo son los de la web (comprobados allí: 4,5:1 o más para el texto).
 */
import { useColorScheme } from "react-native";

const claro = {
  fondo: "#f7f6f2",
  superficie: "#ffffff",
  hundido: "#efede7",
  tinta: "#1c1d1f",
  tintaSuave: "#55585e",
  linea: "#dedbd2",
  lineaFuerte: "#c4c0b4",
  acento: "#1f6f78",
  acentoTinta: "#17565d",
  acentoSuave: "#e3f0f0",
  sobreAcento: "#ffffff",
  exito: "#2d6a3e",
  exitoSuave: "#e6f1e8",
  aviso: "#8a5a00",
  avisoSuave: "#f8eed8",
  peligro: "#a3321f",
  peligroSuave: "#f8e7e3",
  resalte: "#f4e6bf",
  resalteTinta: "#5c4200",
};

export type Colores = typeof claro;

const oscuro: Colores = {
  fondo: "#141517",
  superficie: "#1c1e21",
  hundido: "#101113",
  tinta: "#ebeae6",
  tintaSuave: "#a7a9ad",
  linea: "#2f3236",
  lineaFuerte: "#464a50",
  acento: "#5fb3bb",
  acentoTinta: "#86c8ce",
  acentoSuave: "#18302f",
  sobreAcento: "#0b1415",
  exito: "#79c08c",
  exitoSuave: "#1a2c20",
  aviso: "#e0b25a",
  avisoSuave: "#2e2616",
  peligro: "#f08a76",
  peligroSuave: "#33201c",
  resalte: "#3a3119",
  resalteTinta: "#f1d68f",
};

export const letra = {
  texto: "AtkinsonHyperlegible_400Regular",
  negrita: "AtkinsonHyperlegible_700Bold",
  cursiva: "AtkinsonHyperlegible_400Regular_Italic",
  titulo: "Newsreader_500Medium",
  tituloFuerte: "Newsreader_600SemiBold",
} as const;

export const tam = { cifra: 34, titular: 30, titulo: 22, subtitulo: 18, cuerpo: 17, etiqueta: 15, pie: 13 } as const;
export const esp = { xs: 4, s: 8, m: 12, l: 16, xl: 24, xxl: 32 } as const;
export const radio = { s: 8, m: 12, l: 16 } as const;
/** Lo mínimo que se puede tocar sin fallar (Android pide 48 dp; iOS, 44 pt). */
export const PULSABLE = 48;

export type Tema = { color: Colores; oscuro: boolean };

/** Los colores del modo del sistema (claro u oscuro); cambian solos si el sistema cambia. */
export function useTema(): Tema {
  const esquema = useColorScheme();
  const esOscuro = esquema === "dark";
  return { color: esOscuro ? oscuro : claro, oscuro: esOscuro };
}

export const COLORES = { claro, oscuro };
