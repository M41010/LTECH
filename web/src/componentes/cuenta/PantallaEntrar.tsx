"use client";

import { CircleAlert, Clock } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useEntrar, useEstadoRegistro, useYo } from "@/cliente/consultas";
import { erroresDeFormulario, type ErroresFormulario } from "@/cliente/formularios";
import { destinoTrasEntrar, RUTAS } from "@/cliente/navegacion";
import { Boton } from "../Boton";
import { Campo } from "../Campo";
import { formatoEspera, useEspera } from "./useEspera";

const CAMPOS = ["correo", "contrasena"] as const;
type CampoEntrar = (typeof CAMPOS)[number];

/** Aviso general del formulario (credenciales, sin conexión…), anunciado al aparecer. */
export function AvisoFormulario({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="flex gap-3 rounded-xl border border-peligro/40 bg-peligro-suave p-4 text-tinta">
      <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-peligro" />
      <div className="leading-relaxed">{children}</div>
    </div>
  );
}

export function PantallaEntrar({ volver }: { volver: string | null }) {
  const router = useRouter();
  const entrar = useEntrar();
  const registro = useEstadoRegistro();
  // Si ya hay sesión (p. ej. vuelve atrás tras entrar), no tiene sentido el formulario.
  const yo = useYo();
  const destino = destinoTrasEntrar(volver);
  const [errores, setErrores] = useState<ErroresFormulario<CampoEntrar> | null>(null);
  const espera = useEspera();
  const refCorreo = useRef<HTMLInputElement>(null);
  const refContrasena = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (yo.data) router.replace(destino);
  }, [yo.data, destino, router]);

  const alEnviar = (evento: FormEvent<HTMLFormElement>) => {
    evento.preventDefault();
    const datos = new FormData(evento.currentTarget);
    const correo = String(datos.get("correo") ?? "").trim();
    const contrasena = String(datos.get("contrasena") ?? "");
    const locales: Partial<Record<CampoEntrar, string>> = {};
    if (!correo) locales.correo = "Escribe tu correo.";
    if (!contrasena) locales.contrasena = "Escribe tu contraseña.";
    if (Object.keys(locales).length > 0) {
      setErrores({ campos: locales, general: null, esperar: null });
      (locales.correo ? refCorreo : refContrasena).current?.focus();
      return;
    }
    setErrores(null);
    entrar.mutate(
      { correo, contrasena },
      {
        onSuccess: () => router.replace(destino),
        onError: (error) => {
          const nuevos = erroresDeFormulario(error, CAMPOS);
          setErrores(nuevos);
          if (nuevos.esperar) espera.empezar(nuevos.esperar);
          if (nuevos.campos.correo) refCorreo.current?.focus();
          else if (nuevos.campos.contrasena) refContrasena.current?.focus();
        },
      },
    );
  };

  const bloqueado = espera.restantes > 0;

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-2">
        <h1 className="titulo text-4xl">Entrar</h1>
        {volver && destino !== RUTAS.inicio ? (
          <p className="text-tinta-suave">Tu sesión ha terminado. Entra otra vez y te devolvemos a donde estabas.</p>
        ) : (
          <p className="text-tinta-suave">Hola de nuevo. Tu tutor te espera.</p>
        )}
      </div>

      <form noValidate onSubmit={alEnviar} className="flex flex-col gap-5">
        {errores?.general && (
          <AvisoFormulario>
            <p>{errores.general}</p>
            {bloqueado && (
              <p className="mt-1 inline-flex items-center gap-1.5 font-semibold">
                <Clock aria-hidden className="size-4" />
                Podrás intentarlo de nuevo en <span className="tabular-nums">{formatoEspera(espera.restantes)}</span>
              </p>
            )}
          </AvisoFormulario>
        )}
        <Campo
          ref={refCorreo}
          etiqueta="Correo"
          name="correo"
          type="email"
          autoComplete="email"
          inputMode="email"
          spellCheck={false}
          required
          error={errores?.campos.correo}
        />
        <Campo
          ref={refContrasena}
          etiqueta="Contraseña"
          name="contrasena"
          contrasena
          autoComplete="current-password"
          required
          error={errores?.campos.contrasena}
        />
        <Boton type="submit" tamano="grande" cargando={entrar.isPending} textoCargando="Entrando…" disabled={bloqueado}>
          {bloqueado ? `Espera ${formatoEspera(espera.restantes)}` : "Entrar"}
        </Boton>
      </form>

      {(registro.data?.abierto || registro.data?.pideToken) && (
        <p className="text-tinta-suave">
          ¿Aún no tienes cuenta?{" "}
          <Link href={RUTAS.registro} className="font-semibold text-acento-tinta underline underline-offset-4 hover:decoration-2">
            Crear cuenta
          </Link>
        </p>
      )}
    </div>
  );
}
