"use client";

import { Check, Circle, Lock, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { useEstadoRegistro, useRegistrarse } from "@/cliente/consultas";
import {
  comprobarContrasena,
  erroresDeFormulario,
  LONGITUD_MINIMA_CONTRASENA,
  type ErroresFormulario,
} from "@/cliente/formularios";
import { RUTAS } from "@/cliente/navegacion";
import { Boton, EnlaceBoton } from "../Boton";
import { Campo } from "../Campo";
import { Cargando, ErrorCarga, Hueco } from "../Estados";
import { AvisoFormulario } from "./PantallaEntrar";

const CAMPOS = ["nombre", "correo", "contrasena"] as const;
type CampoRegistro = (typeof CAMPOS)[number];

function Requisito({ cumple, children }: { cumple: boolean | null; children: string }) {
  return (
    <li className="flex items-start gap-2">
      {cumple === null ? (
        <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-tinta-suave" />
      ) : cumple ? (
        <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-exito" />
      ) : (
        <Circle aria-hidden className="mt-0.5 size-4 shrink-0 text-tinta-suave" />
      )}
      <span className={cumple ? "text-tinta" : undefined}>
        {children}
        {cumple === true && <span className="sr-only"> (cumple)</span>}
      </span>
    </li>
  );
}

/**
 * La política se explica antes de escribir y se va marcando lo que ya se cumple. Lo de «no filtrada» solo
 * lo sabe la API: se avisa y, si falla, su mensaje sale junto al campo.
 */
function PoliticaContrasena({ contrasena, nombre, correo }: { contrasena: string; nombre: string; correo: string }) {
  const comprobacion = comprobarContrasena(contrasena, { nombre, correo });
  const escrita = contrasena.length > 0;
  return (
    <ul className="flex flex-col gap-1.5 pt-1">
      <Requisito cumple={escrita ? comprobacion.longitud : false}>
        {`Al menos ${LONGITUD_MINIMA_CONTRASENA} caracteres (una frase corta funciona muy bien).`}
      </Requisito>
      <Requisito cumple={escrita ? comprobacion.sinDatosPersonales : false}>Sin tu nombre ni tu correo.</Requisito>
      <Requisito cumple={null}>Que no sea una contraseña conocida o filtrada: lo comprobamos al crear la cuenta.</Requisito>
    </ul>
  );
}

export function PantallaRegistro() {
  const router = useRouter();
  const estado = useEstadoRegistro();
  const registrarse = useRegistrarse();
  const [valores, setValores] = useState({ nombre: "", correo: "", contrasena: "" });
  const [errores, setErrores] = useState<ErroresFormulario<CampoRegistro> | null>(null);
  const formulario = useRef<HTMLFormElement>(null);

  const enfocarPrimero = (campos: Partial<Record<CampoRegistro, string>>) => {
    const primero = CAMPOS.find((c) => campos[c]);
    if (primero) formulario.current?.querySelector<HTMLInputElement>(`[name="${primero}"]`)?.focus();
  };

  const cambiar = (campo: CampoRegistro) => (evento: { target: { value: string } }) => {
    setValores((v) => ({ ...v, [campo]: evento.target.value }));
    // El error de un campo se quita en cuanto se corrige.
    if (errores?.campos[campo]) setErrores({ ...errores, campos: { ...errores.campos, [campo]: undefined } });
  };

  const alEnviar = (evento: FormEvent<HTMLFormElement>) => {
    evento.preventDefault();
    const datos = { nombre: valores.nombre.trim(), correo: valores.correo.trim(), contrasena: valores.contrasena };
    const locales: Partial<Record<CampoRegistro, string>> = {};
    if (!datos.nombre) locales.nombre = "Escribe tu nombre.";
    if (!datos.correo) locales.correo = "Escribe tu correo.";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(datos.correo)) locales.correo = "Escribe un correo válido, como nombre@ejemplo.com.";
    const comprobacion = comprobarContrasena(datos.contrasena, datos);
    if (!comprobacion.longitud) {
      locales.contrasena = `La contraseña debe tener al menos ${LONGITUD_MINIMA_CONTRASENA} caracteres.`;
    } else if (!comprobacion.sinDatosPersonales) {
      locales.contrasena = "La contraseña no puede contener tu nombre ni tu correo.";
    }
    if (Object.keys(locales).length > 0) {
      setErrores({ campos: locales, general: null, esperar: null });
      enfocarPrimero(locales);
      return;
    }
    setErrores(null);
    registrarse.mutate(datos, {
      onSuccess: () => router.replace(RUTAS.nuevoPerfil),
      onError: (error) => {
        const nuevos = erroresDeFormulario(error, CAMPOS);
        setErrores(nuevos);
        enfocarPrimero(nuevos.campos);
      },
    });
  };

  if (estado.isPending) {
    return (
      <Cargando>
        <div className="flex flex-col gap-4">
          <Hueco className="h-10 w-2/3" />
          <Hueco className="h-12" />
          <Hueco className="h-12" />
          <Hueco className="h-12" />
        </div>
      </Cargando>
    );
  }
  if (estado.isError) return <ErrorCarga error={estado.error} reintentar={() => estado.refetch()} />;

  if (!estado.data.abierto) {
    return (
      <div className="flex flex-col items-start gap-5">
        <Lock aria-hidden className="size-8 text-tinta-suave" strokeWidth={1.5} />
        <h1 className="titulo text-4xl">El registro está cerrado</h1>
        <p className="leading-relaxed text-tinta-suave">
          Ahora mismo no se pueden crear cuentas nuevas. Si ya tienes una, entra con tu correo y tu contraseña.
        </p>
        <EnlaceBoton href={RUTAS.entrar} tamano="grande">
          Ir a «Entrar»
        </EnlaceBoton>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-2">
        <h1 className="titulo text-4xl">Crear cuenta</h1>
        <p className="text-tinta-suave">Un minuto y empiezas con tu primer idioma.</p>
      </div>

      <form ref={formulario} noValidate onSubmit={alEnviar} className="flex flex-col gap-5">
        {errores?.general && (
          <AvisoFormulario>
            <p>{errores.general}</p>
          </AvisoFormulario>
        )}
        <Campo
          etiqueta="Nombre"
          name="nombre"
          autoComplete="given-name"
          maxLength={100}
          required
          value={valores.nombre}
          onChange={cambiar("nombre")}
          error={errores?.campos.nombre}
          ayuda="Como quieres que te llame el tutor."
        />
        <Campo
          etiqueta="Correo"
          name="correo"
          type="email"
          autoComplete="email"
          inputMode="email"
          spellCheck={false}
          required
          value={valores.correo}
          onChange={cambiar("correo")}
          error={errores?.campos.correo}
        />
        <Campo
          etiqueta="Contraseña"
          name="contrasena"
          contrasena
          autoComplete="new-password"
          required
          value={valores.contrasena}
          onChange={cambiar("contrasena")}
          error={errores?.campos.contrasena}
          ayuda={<PoliticaContrasena {...valores} />}
        />
        <Boton type="submit" tamano="grande" cargando={registrarse.isPending} textoCargando="Creando la cuenta…">
          Crear cuenta
        </Boton>
      </form>

      <p className="text-tinta-suave">
        ¿Ya tienes cuenta?{" "}
        <Link href={RUTAS.entrar} className="font-semibold text-acento-tinta underline underline-offset-4 hover:decoration-2">
          Entrar
        </Link>
      </p>
    </div>
  );
}
