"use client";

import { Download, KeyRound, Trash2, UserRound } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { RUTA_EXPORTACION, useBorrarCuenta, useCambiarContrasena, useCambiarNombre, useYo } from "@/cliente/consultas";
import { fechaLarga, plural } from "@/cliente/formato";
import {
  comprobarContrasena,
  erroresDeFormulario,
  LONGITUD_MINIMA_CONTRASENA,
  type ErroresFormulario,
} from "@/cliente/formularios";
import { anunciarSalida, RUTAS } from "@/cliente/navegacion";
import type { Usuario } from "@/lib/tipos";
import { Boton, clasesBoton } from "../Boton";
import { Campo } from "../Campo";
import { AvisoFormulario } from "../cuenta/PantallaEntrar";
import { AccionesDialogo, Dialogo } from "../Dialogo";
import { Cargando, ErrorCarga, Hueco } from "../Estados";
import { Pagina } from "../MarcoApp";

function Seccion({ titulo, icono, children }: { titulo: string; icono: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-5 rounded-2xl border border-linea bg-superficie p-6">
      <h2 className="titulo flex items-center gap-2 text-2xl">
        {icono}
        {titulo}
      </h2>
      {children}
    </section>
  );
}

/** Aviso de que algo ha salido bien, anunciado al aparecer. */
function Hecho({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="rounded-lg bg-exito-suave px-4 py-3 font-semibold text-exito">
      {children}
    </p>
  );
}

function FormularioNombre({ usuario }: { usuario: Usuario }) {
  const cambiar = useCambiarNombre();
  const [nombre, setNombre] = useState(usuario.nombre);
  const [error, setError] = useState<string | null>(null);

  const alEnviar = (evento: FormEvent<HTMLFormElement>) => {
    evento.preventDefault();
    if (!nombre.trim()) {
      setError("Escribe tu nombre.");
      return;
    }
    setError(null);
    cambiar.mutate(nombre.trim(), {
      onError: (e) => {
        const errores = erroresDeFormulario(e, ["nombre"] as const);
        setError(errores.campos.nombre ?? errores.general);
      },
    });
  };

  return (
    <form noValidate onSubmit={alEnviar} className="flex flex-col gap-4">
      <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-[auto_1fr]">
        <dt className="font-semibold">Correo</dt>
        <dd className="text-tinta-suave">{usuario.correo}</dd>
        <dt className="font-semibold">Cuenta creada</dt>
        <dd className="text-tinta-suave">{fechaLarga(usuario.creadoEn)}</dd>
        <dt className="font-semibold">Rol</dt>
        <dd className="text-tinta-suave">{usuario.rol === "admin" ? "Administras LTECH" : "Alumno"}</dd>
      </dl>
      <Campo
        etiqueta="Nombre"
        name="nombre"
        autoComplete="given-name"
        maxLength={100}
        value={nombre}
        onChange={(e) => {
          setNombre(e.target.value);
          cambiar.reset();
        }}
        error={error ?? undefined}
        ayuda="Como quieres que te llame el tutor."
      />
      {cambiar.isSuccess && <Hecho>Nombre guardado.</Hecho>}
      <div>
        <Boton type="submit" cargando={cambiar.isPending} textoCargando="Guardando…" disabled={nombre.trim() === usuario.nombre}>
          Guardar el nombre
        </Boton>
      </div>
    </form>
  );
}

const CAMPOS_CONTRASENA = ["actual", "nueva"] as const;
type CampoContrasena = (typeof CAMPOS_CONTRASENA)[number];

function FormularioContrasena({ usuario }: { usuario: Usuario }) {
  const cambiar = useCambiarContrasena();
  const [valores, setValores] = useState({ actual: "", nueva: "" });
  const [errores, setErrores] = useState<ErroresFormulario<CampoContrasena> | null>(null);
  const formulario = useRef<HTMLFormElement>(null);

  const enfocar = (campos: Partial<Record<CampoContrasena, string>>) => {
    const primero = CAMPOS_CONTRASENA.find((c) => campos[c]);
    if (primero) formulario.current?.querySelector<HTMLInputElement>(`[name="${primero}"]`)?.focus();
  };

  const alEnviar = (evento: FormEvent<HTMLFormElement>) => {
    evento.preventDefault();
    const locales: Partial<Record<CampoContrasena, string>> = {};
    if (!valores.actual) locales.actual = "Escribe tu contraseña actual.";
    const comprobacion = comprobarContrasena(valores.nueva, usuario);
    if (!comprobacion.longitud) locales.nueva = `La contraseña debe tener al menos ${LONGITUD_MINIMA_CONTRASENA} caracteres.`;
    else if (!comprobacion.sinDatosPersonales) locales.nueva = "La contraseña no puede contener tu nombre ni tu correo.";
    if (Object.keys(locales).length > 0) {
      setErrores({ campos: locales, general: null, esperar: null });
      enfocar(locales);
      return;
    }
    setErrores(null);
    cambiar.mutate(valores, {
      onSuccess: () => setValores({ actual: "", nueva: "" }),
      onError: (error) => {
        const nuevos = erroresDeFormulario(error, CAMPOS_CONTRASENA);
        setErrores(nuevos);
        enfocar(nuevos.campos);
      },
    });
  };

  const cambio = (campo: CampoContrasena) => (evento: { target: { value: string } }) => {
    setValores((v) => ({ ...v, [campo]: evento.target.value }));
    cambiar.reset();
    if (errores?.campos[campo]) setErrores({ ...errores, campos: { ...errores.campos, [campo]: undefined } });
  };

  return (
    <form ref={formulario} noValidate onSubmit={alEnviar} className="flex flex-col gap-4">
      <p className="leading-relaxed text-tinta-suave">
        Al cambiarla se cierran tus sesiones en los demás navegadores y en la app; esta sigue abierta.
      </p>
      {errores?.general && (
        <AvisoFormulario>
          <p>{errores.general}</p>
        </AvisoFormulario>
      )}
      <Campo
        etiqueta="Contraseña actual"
        name="actual"
        contrasena
        autoComplete="current-password"
        value={valores.actual}
        onChange={cambio("actual")}
        error={errores?.campos.actual}
      />
      <Campo
        etiqueta="Contraseña nueva"
        name="nueva"
        contrasena
        autoComplete="new-password"
        value={valores.nueva}
        onChange={cambio("nueva")}
        error={errores?.campos.nueva}
        ayuda={`Al menos ${LONGITUD_MINIMA_CONTRASENA} caracteres, sin tu nombre ni tu correo, y que no sea una contraseña conocida.`}
      />
      {cambiar.isSuccess && (
        <Hecho>
          Contraseña cambiada.{" "}
          {cambiar.data.sesionesCerradas > 0
            ? `Se ${cambiar.data.sesionesCerradas === 1 ? "ha" : "han"} cerrado ${plural(cambiar.data.sesionesCerradas, "sesión", "sesiones")} en otros dispositivos.`
            : "No tenías otras sesiones abiertas."}
        </Hecho>
      )}
      <div>
        <Boton type="submit" cargando={cambiar.isPending} textoCargando="Cambiando…" icono={<KeyRound aria-hidden className="size-4" />}>
          Cambiar la contraseña
        </Boton>
      </div>
    </form>
  );
}

function BorrarCuenta() {
  const router = useRouter();
  const borrar = useBorrarCuenta();
  const [abierto, setAbierto] = useState(false);
  const [contrasena, setContrasena] = useState("");
  const [errores, setErrores] = useState<ErroresFormulario<"contrasena"> | null>(null);

  const cerrar = () => {
    borrar.reset();
    setErrores(null);
    setContrasena("");
    setAbierto(false);
  };

  const alBorrar = (evento: FormEvent<HTMLFormElement>) => {
    evento.preventDefault();
    if (!contrasena) {
      setErrores({ campos: { contrasena: "Escribe tu contraseña para confirmar." }, general: null, esperar: null });
      return;
    }
    borrar.mutate(contrasena, {
      onSuccess: () => {
        anunciarSalida();
        router.replace(RUTAS.entrar);
      },
      onError: (error) => setErrores(erroresDeFormulario(error, ["contrasena"] as const)),
    });
  };

  return (
    <>
      <p className="leading-relaxed text-tinta-suave">
        Se borra todo, ya y sin vuelta atrás: tus idiomas, sesiones y mensajes, errores, vocabulario y evaluaciones, y
        se cierran tus sesiones en todos los dispositivos. Si quieres guardar una copia, descarga antes tus datos.
      </p>
      <div>
        <Boton variante="peligro" onClick={() => setAbierto(true)} icono={<Trash2 aria-hidden className="size-4" />}>
          Borrar mi cuenta
        </Boton>
      </div>
      <Dialogo
        abierto={abierto}
        alCerrar={cerrar}
        rol="alertdialog"
        titulo="¿Borrar tu cuenta para siempre?"
        descripcion="No se puede deshacer: no queda ninguna copia en LTECH. Escribe tu contraseña para confirmar."
      >
        <form noValidate onSubmit={alBorrar} className="flex flex-col gap-4">
          {errores?.general && (
            <AvisoFormulario>
              <p>{errores.general}</p>
            </AvisoFormulario>
          )}
          <Campo
            etiqueta="Tu contraseña"
            name="contrasena"
            contrasena
            autoComplete="current-password"
            value={contrasena}
            onChange={(e) => setContrasena(e.target.value)}
            error={errores?.campos.contrasena}
          />
          <AccionesDialogo>
            <Boton variante="secundario" onClick={cerrar} autoFocus>
              Cancelar
            </Boton>
            <Boton type="submit" variante="peligro" cargando={borrar.isPending} textoCargando="Borrando…">
              Borrar para siempre
            </Boton>
          </AccionesDialogo>
        </form>
      </Dialogo>
    </>
  );
}

/** «Tu cuenta» (ADR 0016): nombre, contraseña, exportar tus datos y borrar la cuenta. */
export function PantallaCuenta() {
  const yo = useYo();

  return (
    <Pagina estrecha>
      <h1 className="titulo text-4xl">Tu cuenta</h1>
      {yo.isPending ? (
        <Cargando>
          <Hueco className="h-64" />
        </Cargando>
      ) : yo.isError ? (
        <ErrorCarga error={yo.error} reintentar={() => yo.refetch()} />
      ) : (
        <>
          <Seccion titulo="Tus datos" icono={<UserRound aria-hidden className="size-5 text-tinta-suave" />}>
            <FormularioNombre usuario={yo.data.usuario} />
          </Seccion>
          <Seccion titulo="Contraseña" icono={<KeyRound aria-hidden className="size-5 text-tinta-suave" />}>
            <FormularioContrasena usuario={yo.data.usuario} />
          </Seccion>
          <Seccion titulo="Descargar tus datos" icono={<Download aria-hidden className="size-5 text-tinta-suave" />}>
            <p className="leading-relaxed text-tinta-suave">
              Un archivo JSON con todo lo que LTECH guarda de ti, ya descifrado: tus idiomas y niveles, cada sesión con sus
              mensajes y su análisis, tus errores, tu vocabulario con sus repasos y tus evaluaciones. Guárdalo en un sitio
              seguro: lleva todo lo que has escrito.
            </p>
            <div>
              <a href={RUTA_EXPORTACION} download className={clasesBoton("secundario")}>
                <Download aria-hidden className="size-4" />
                Descargar mis datos
              </a>
            </div>
          </Seccion>
          <Seccion titulo="Borrar la cuenta" icono={<Trash2 aria-hidden className="size-5 text-peligro" />}>
            <BorrarCuenta />
          </Seccion>
        </>
      )}
    </Pagina>
  );
}
