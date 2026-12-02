import { BookOpenCheck, Gauge, MessagesSquare, Repeat } from "lucide-react";
import type { LucideIcon } from "lucide-react";

// Portada provisional: dice qué es LTECH mientras llegan las pantallas de verdad (entrar, perfiles, chat).

const FUNCIONES: { icono: LucideIcon; titulo: string; texto: string }[] = [
  {
    icono: MessagesSquare,
    titulo: "Una sesión al día con el tutor",
    texto: "Conversación por texto adaptada a tu nivel. Corrige al momento lo que se repite o cambia el sentido, sin cortarte por cada fallo menor.",
  },
  {
    icono: Gauge,
    titulo: "Tu nivel MCER, por destrezas",
    texto: "Una evaluación inicial y otras periódicas: comprensión lectora, expresión escrita, gramática y vocabulario, de A1 a C2.",
  },
  {
    icono: BookOpenCheck,
    titulo: "Tus errores recurrentes",
    texto: "Cada sesión se analiza y los errores que repites se registran hasta que dejas de cometerlos.",
  },
  {
    icono: Repeat,
    titulo: "Vocabulario con repaso espaciado",
    texto: "Las expresiones nuevas pasan a tarjetas que se repasan justo antes de olvidarlas (FSRS).",
  },
];

export default function Portada() {
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-12 px-6 py-16 sm:py-24">
      <header className="flex flex-col gap-4">
        <p className="text-sm font-semibold uppercase tracking-widest text-acento-tinta">LTECH</p>
        <h1 className="text-4xl font-bold leading-tight sm:text-5xl">Un tutor de idiomas que se acuerda de ti</h1>
        <p className="max-w-2xl text-lg leading-relaxed text-tinta-suave">
          Practica inglés, italiano, francés o alemán con un tutor de IA que conoce tu nivel, recuerda tus errores y te
          explica en español lo justo según lo que ya sabes.
        </p>
      </header>

      <ul className="grid gap-4 sm:grid-cols-2">
        {FUNCIONES.map(({ icono: Icono, titulo, texto }) => (
          <li key={titulo} className="flex flex-col gap-3 rounded-xl border border-linea bg-superficie p-5">
            <Icono aria-hidden className="size-6 text-acento" strokeWidth={1.75} />
            <h2 className="text-lg font-semibold">{titulo}</h2>
            <p className="leading-relaxed text-tinta-suave">{texto}</p>
          </li>
        ))}
      </ul>

      <p className="rounded-xl bg-acento-suave px-5 py-4 text-acento-tinta">
        En construcción: muy pronto podrás crear tu cuenta y empezar tu primera sesión.
      </p>
    </main>
  );
}
