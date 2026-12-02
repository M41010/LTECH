"use client";

import { Check, Circle, Lock, MailCheck, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { type DatosRegistro, useComprobarInvitacion, useEstadoRegistro, useRegistrarse } from "@/cliente/consultas";
import { fechaLarga } from "@/cliente/formato";
import {
  comprobarContrasena,
  erroresDeFormulario,
  LONGITUD_MINIMA_CONTRASENA,
  type ErroresFormulario,
} from "@/cliente/formularios";
import { RUTAS } from "@/cliente/navegacion";
import { Boton, EnlaceBoton } from "../Boton";
import { Campo } from "../Campo";
import { Cargando, ErrorCarga, Hueco, mensajeDeError } from "../Estados";
import { AvisoFormulario } from "./PantallaEntrar";

const CAMPOS = ["nombre", "correo", "contrasena", "tokenPrimeraCuenta"] as const;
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

function Cargandose() {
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

/** Pantalla sin formulario: el registro está cerrado o la invitación no vale. */
function SinFormulario({ titulo, children }: { titulo: string; children: string }) {
  return (
    <div className="flex flex-col items-start gap-5">
      <Lock aria-hidden className="size-8 text-tinta-suave" strokeWidth={1.5} />
      <h1 className="titulo text-4xl">{titulo}</h1>
      <p className="leading-relaxed text-tinta-suave">{children}</p>
      <EnlaceBoton href={RUTAS.entrar} tamano="grande">
        Ir a «Entrar»
      </EnlaceBoton>
    </div>
  );
}

/**
 * Crear cuenta (ADR 0016). Con `?invitacion=…` se comprueba la invitación antes de enseñar el formulario (y, si va
 * atada a un correo, ese correo ya viene puesto). Sin invitación, el formulario solo sale si el registro está abierto
 * o si es la primera cuenta (con el código TOKEN_PRIMERA_CUENTA si el servidor lo pide).
 */
export function PantallaRegistro({ invitacion = null }: { invitacion?: string | null }) {
  const router = useRouter();
  const estado = useEstadoRegistro();
  const comprobacion = useComprobarInvitacion(invitacion);
  const registrarse = useRegistrarse();
  const [valores, setValores] = useState({ nombre: "", correo: "", contrasena: "", tokenPrimeraCuenta: "" });
  const [errores, setErrores] = useState<ErroresFormulario<CampoRegistro> | null>(null);
  const formulario = useRef<HTMLFormElement>(null);
  const correoInvitado = comprobacion.data?.invitacion.correo ?? null;

  // El token no se queda en la barra de direcciones ni en el historial: ya está en la memoria de la página.
  useEffect(() => {
    if (invitacion && window.location.search.includes("invitacion=")) window.history.replaceState(null, "", RUTAS.registro);
  }, [invitacion]);

  const enfocarPrimero = (campos: Partial<Record<CampoRegistro, string>>) => {
    const primero = CAMPOS.find((c) => campos[c]);
    if (primero) formulario.current?.querySelector<HTMLInputElement>(`[name="${primero}"]`)?.focus();
  };

  const cambiar = (campo: CampoRegistro) => (evento: { target: { value: string } }) => {
    setValores((v) => ({ ...v, [campo]: evento.target.value }));
    // El error de un campo se quita en cuanto se corrige.
    if (errores?.campos[campo]) setErrores({ ...errores, campos: { ...errores.campos, [campo]: undefined } });
  };

  const pideToken = !invitacion && estado.data?.pideToken === true;

  const alEnviar = (evento: FormEvent<HTMLFormElement>) => {
    evento.preventDefault();
    const datos: DatosRegistro = {
      nombre: valores.nombre.trim(),
      correo: (correoInvitado ?? valores.correo).trim(),
      contrasena: valores.contrasena,
    };
    if (invitacion) datos.invitacion = invitacion;
    if (pideToken) datos.tokenPrimeraCuenta = valores.tokenPrimeraCuenta.trim();
    const locales: Partial<Record<CampoRegistro, string>> = {};
    if (!datos.nombre) locales.nombre = "Escribe tu nombre.";
    if (!datos.correo) locales.correo = "Escribe tu correo.";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(datos.correo)) locales.correo = "Escribe un correo válido, como nombre@ejemplo.com.";
    const comprobacionContrasena = comprobarContrasena(datos.contrasena, datos);
    if (!comprobacionContrasena.longitud) {
      locales.contrasena = `La contraseña debe tener al menos ${LONGITUD_MINIMA_CONTRASENA} caracteres.`;
    } else if (!comprobacionContrasena.sinDatosPersonales) {
      locales.contrasena = "La contraseña no puede contener tu nombre ni tu correo.";
    }
    if (pideToken && !datos.tokenPrimeraCuenta) locales.tokenPrimeraCuenta = "Escribe el código de la primera cuenta.";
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

  if (invitacion) {
    if (comprobacion.isPending) return <Cargandose />;
    if (comprobacion.isError) {
      return <SinFormulario titulo="Esta invitación no vale">{mensajeDeError(comprobacion.error)}</SinFormulario>;
    }
  } else {
    if (estado.isPending) return <Cargandose />;
    if (estado.isError) return <ErrorCarga error={estado.error} reintentar={() => estado.refetch()} />;
    if (!estado.data.abierto && !estado.data.pideToken) {
      return (
        <SinFormulario titulo="El registro está cerrado">
          Para crear una cuenta hace falta una invitación: pide el enlace a quien administra LTECH. Si ya tienes cuenta,
          entra con tu correo y tu contraseña.
        </SinFormulario>
      );
    }
  }

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-2">
        <h1 className="titulo text-4xl">Crear cuenta</h1>
        <p className="text-tinta-suave">Un minuto y empiezas con tu primer idioma.</p>
      </div>

      {comprobacion.data && (
        <p className="flex gap-3 rounded-xl border border-linea bg-acento-suave p-4 leading-relaxed">
          <MailCheck aria-hidden className="mt-0.5 size-5 shrink-0 text-acento-tinta" />
          <span>
            Te han invitado a LTECH{correoInvitado ? ` con el correo ${correoInvitado}` : ""}. La invitación vale hasta el{" "}
            {fechaLarga(comprobacion.data.invitacion.caducaEn)} y solo sirve una vez.
          </span>
        </p>
      )}
      {pideToken && (
        <p className="leading-relaxed text-tinta-suave">
          Es la primera cuenta: será la de quien administra LTECH. El servidor pide el código de <code>TOKEN_PRIMERA_CUENTA</code>{" "}
          (está en su archivo <code>.env</code>).
        </p>
      )}

      <form ref={formulario} noValidate onSubmit={alEnviar} className="flex flex-col gap-5">
        {errores?.general && (
          <AvisoFormulario>
            <p>{errores.general}</p>
          </AvisoFormulario>
        )}
        {pideToken && (
          <Campo
            etiqueta="Código de la primera cuenta"
            name="tokenPrimeraCuenta"
            autoComplete="off"
            spellCheck={false}
            required
            value={valores.tokenPrimeraCuenta}
            onChange={cambiar("tokenPrimeraCuenta")}
            error={errores?.campos.tokenPrimeraCuenta}
          />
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
          readOnly={correoInvitado !== null}
          value={correoInvitado ?? valores.correo}
          onChange={cambiar("correo")}
          error={errores?.campos.correo}
          ayuda={correoInvitado ? "La invitación es para este correo." : undefined}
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
          ayuda={<PoliticaContrasena contrasena={valores.contrasena} nombre={valores.nombre} correo={correoInvitado ?? valores.correo} />}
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
