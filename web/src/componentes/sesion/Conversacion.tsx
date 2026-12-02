"use client";

import { CircleAlert, Mic, PencilLine, RotateCcw } from "lucide-react";
import type { ReactNode } from "react";
import type { EstadoChat } from "@/cliente/chat";
import type { EstadoReproductor } from "@/cliente/voz";
import type { Mensaje } from "@/lib/tipos";
import { Boton } from "../Boton";
import { Enfasis } from "../Enfasis";
import { TextoRico } from "../TextoRico";
import { BotonEscuchar } from "./ControlesVoz";

/**
 * Lo que dice el tutor: texto sobre el papel, con un filete de color al margen, como en un cuaderno. Terminado,
 * con el Markdown seguro (la lección lleva títulos, listas y soluciones plegadas); mientras llega, tal cual con
 * el cursor, para que no salte la maquetación a cada trozo.
 */
function TextoTutor({ texto, escribiendo = false, lang }: { texto: string; escribiendo?: boolean; lang: string }) {
  return (
    <div lang={lang} className="max-w-[68ch] border-l-2 border-acento/50 pl-4 text-[1.0625rem] leading-relaxed sm:pl-5">
      {escribiendo ? (
        <p className="cursor-streaming whitespace-pre-wrap">
          <Enfasis texto={texto} />
        </p>
      ) : (
        <TextoRico texto={texto} />
      )}
    </div>
  );
}

/** Lo que dice la persona: a la derecha, en una tarjeta hundida. Si lo dictó, con un micrófono pequeño. */
function TextoUsuario({ texto, fallido = false, porVoz = false, lang }: { texto: string; fallido?: boolean; porVoz?: boolean; lang: string }) {
  return (
    <>
    <div
      lang={lang}
      className={`ml-auto max-w-[min(85%,60ch)] rounded-2xl rounded-br-md px-4 py-3 text-[1.0625rem] leading-relaxed whitespace-pre-wrap ${
        fallido ? "border border-dashed border-peligro/60 bg-peligro-suave" : "bg-hundido"
      }`}
    >
      {texto}
    </div>
    {porVoz && (
      <p className="ml-auto flex items-center gap-1 text-xs text-tinta-suave">
        <Mic aria-hidden className="size-3.5" />
        Dictado por voz
      </p>
    )}
    </>
  );
}

function Escribiendo() {
  return (
    <div className="flex items-center gap-1.5 border-l-2 border-acento/50 py-2 pl-4 sm:pl-5" aria-hidden>
      {[0, 1, 2].map((i) => (
        <span key={i} className="punto-escribiendo size-2 rounded-full bg-acento" style={{ animationDelay: `${i * 160}ms` }} />
      ))}
    </div>
  );
}

function Turno({ rol, children }: { rol: Mensaje["rol"]; children: ReactNode }) {
  return (
    <li className="flex flex-col gap-1.5">
      <span className="sr-only">{rol === "tutor" ? "Tutor:" : "Tú:"}</span>
      {children}
    </li>
  );
}

/**
 * La conversación. `lang` es el idioma del perfil: los lectores de pantalla pronuncian cada mensaje en su
 * idioma (aunque el tutor a veces explica en español, es lo que más se acerca).
 */
export function Conversacion({
  estado,
  lang,
  alReenviar,
  alEditar,
  escuchar,
}: {
  estado: EstadoChat;
  lang: string;
  alReenviar?: (contenido: string) => void;
  alEditar?: (contenido: string) => void;
  /** Con la voz activada: el estado del reproductor y qué hacer al pulsar «Escuchar» en un mensaje del tutor. */
  escuchar?: { estado: EstadoReproductor; alternar: (mensajeId: string) => void };
}) {
  const { mensajes, pendiente, respuesta, fase, fallo } = estado;
  return (
    <ol aria-label="Conversación" className="flex flex-col gap-7">
      {mensajes.map((m) => (
        <Turno key={m.id} rol={m.rol}>
          {m.rol === "tutor" ? (
            <>
              <TextoTutor texto={m.contenido} lang={lang} />
              {escuchar && <BotonEscuchar mensajeId={m.id} estado={escuchar.estado} alPulsar={escuchar.alternar} />}
            </>
          ) : (
            <TextoUsuario texto={m.contenido} porVoz={m.origen === "voz"} lang={lang} />
          )}
        </Turno>
      ))}

      {pendiente !== null && (
        <Turno rol="usuario">
          <TextoUsuario texto={pendiente} fallido={fase === "fallo"} porVoz={estado.pendienteVoz !== null} lang={lang} />
          {fase === "fallo" && fallo && (
            <div className="ml-auto flex max-w-[min(85%,60ch)] flex-col items-end gap-2 text-right">
              <p role="alert" className="flex items-start gap-1.5 text-sm text-peligro">
                <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                <span>{fallo.mensaje}</span>
              </p>
              <div className="flex flex-wrap justify-end gap-2">
                {!fallo.guardado && alEditar && (
                  <Boton variante="sutil" tamano="pequeno" onClick={() => alEditar(pendiente)} icono={<PencilLine aria-hidden className="size-4" />}>
                    Editar
                  </Boton>
                )}
                {alReenviar && (
                  <Boton
                    variante="secundario"
                    tamano="pequeno"
                    onClick={() => alReenviar(pendiente)}
                    icono={<RotateCcw aria-hidden className="size-4" />}
                  >
                    Reenviar
                  </Boton>
                )}
              </div>
            </div>
          )}
        </Turno>
      )}

      {fase === "esperando" && (
        <Turno rol="tutor">
          <Escribiendo />
        </Turno>
      )}
      {fase === "escribiendo" && (
        <Turno rol="tutor">
          <TextoTutor texto={respuesta} escribiendo lang={lang} />
        </Turno>
      )}
    </ol>
  );
}
