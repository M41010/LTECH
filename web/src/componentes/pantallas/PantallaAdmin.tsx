"use client";

import { Ban, Check, Copy, MailPlus, Users } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useCrearInvitacion, useCuentas, useInvitaciones, useRevocarInvitacion } from "@/cliente/consultas";
import { fechaLarga, fechaRelativa, NOMBRES_ESTADO_INVITACION } from "@/cliente/formato";
import { erroresDeFormulario, type ErroresFormulario } from "@/cliente/formularios";
import { enlaceInvitacion } from "@/cliente/navegacion";
import type { EstadoInvitacion, Invitacion } from "@/lib/tipos";
import { Boton } from "../Boton";
import { Campo } from "../Campo";
import { Etiqueta } from "../Correccion";
import { AvisoFormulario } from "../cuenta/PantallaEntrar";
import { AccionesDialogo, Dialogo } from "../Dialogo";
import { Cargando, ErrorCarga, Hueco, mensajeDeError, Vacio } from "../Estados";
import { Pagina } from "../MarcoApp";

const DIAS = [1, 3, 7, 14, 30] as const;
const TONO_ESTADO: Record<EstadoInvitacion, "acento" | "exito" | "neutro" | "aviso"> = {
  pendiente: "acento",
  usada: "exito",
  revocada: "neutro",
  caducada: "aviso",
};

/** El enlace recién creado: solo se ve ahora (la API guarda su hash), con un botón para copiarlo. */
function EnlaceCreado({ enlace, correo }: { enlace: string; correo: string | null }) {
  const [copiado, setCopiado] = useState<boolean | null>(null);
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(enlace);
      setCopiado(true);
    } catch {
      setCopiado(false);
    }
  };
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-acento/40 bg-acento-suave p-4">
      <p className="font-semibold">
        Invitación creada{correo ? ` para ${correo}` : ""}. Copia el enlace ahora: no se vuelve a enseñar.
      </p>
      <label className="flex flex-col gap-1.5">
        <span className="text-sm text-tinta-suave">Enlace para registrarse (mándalo por un canal privado)</span>
        <input
          readOnly
          value={enlace}
          onFocus={(e) => e.currentTarget.select()}
          className="min-h-11 w-full rounded-lg border border-borde-control bg-superficie px-3 font-mono text-sm"
        />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Boton variante="secundario" tamano="pequeno" onClick={copiar} icono={copiado ? <Check aria-hidden className="size-4" /> : <Copy aria-hidden className="size-4" />}>
          {copiado ? "Copiado" : "Copiar el enlace"}
        </Boton>
        <span role="status" className="text-sm text-tinta-suave">
          {copiado === false ? "No se ha podido copiar: selecciónalo y cópialo a mano." : ""}
        </span>
      </div>
    </div>
  );
}

function FormularioInvitacion() {
  const crear = useCrearInvitacion();
  const [correo, setCorreo] = useState("");
  const [dias, setDias] = useState<number>(7);
  const [errores, setErrores] = useState<ErroresFormulario<"correo" | "dias"> | null>(null);

  const alEnviar = (evento: FormEvent<HTMLFormElement>) => {
    evento.preventDefault();
    const limpio = correo.trim();
    if (limpio && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(limpio)) {
      setErrores({ campos: { correo: "Escribe un correo válido, como nombre@ejemplo.com, o déjalo vacío." }, general: null, esperar: null });
      return;
    }
    setErrores(null);
    crear.mutate(
      { correo: limpio || null, dias },
      {
        onSuccess: () => setCorreo(""),
        onError: (error) => setErrores(erroresDeFormulario(error, ["correo", "dias"] as const)),
      },
    );
  };

  return (
    <div className="flex flex-col gap-5">
      <form noValidate onSubmit={alEnviar} className="flex flex-col gap-4">
        {errores?.general && (
          <AvisoFormulario>
            <p>{errores.general}</p>
          </AvisoFormulario>
        )}
        <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
          <Campo
            etiqueta="Correo (opcional)"
            name="correo"
            type="email"
            inputMode="email"
            spellCheck={false}
            autoComplete="off"
            value={correo}
            onChange={(e) => setCorreo(e.target.value)}
            error={errores?.campos.correo}
            ayuda="Con correo, la invitación solo vale para ese correo."
          />
          <label className="flex flex-col gap-1.5">
            <span className="font-semibold">Vale durante</span>
            <select
              name="dias"
              value={dias}
              onChange={(e) => setDias(Number(e.target.value))}
              className="min-h-12 rounded-lg border border-borde-control bg-superficie px-3 text-base"
            >
              {DIAS.map((d) => (
                <option key={d} value={d}>
                  {d === 1 ? "1 día" : `${d} días`}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div>
          <Boton type="submit" cargando={crear.isPending} textoCargando="Creando…" icono={<MailPlus aria-hidden className="size-4" />}>
            Crear invitación
          </Boton>
        </div>
      </form>
      {crear.data && <EnlaceCreado enlace={enlaceInvitacion(window.location.origin, crear.data.token)} correo={crear.data.invitacion.correo} />}
    </div>
  );
}

function ListaInvitaciones() {
  const invitaciones = useInvitaciones();
  const revocar = useRevocarInvitacion();
  const [aAnular, setAAnular] = useState<Invitacion | null>(null);

  const cerrar = () => {
    revocar.reset();
    setAAnular(null);
  };

  if (invitaciones.isPending) {
    return (
      <Cargando>
        <Hueco className="h-24" />
      </Cargando>
    );
  }
  if (invitaciones.isError) return <ErrorCarga error={invitaciones.error} reintentar={() => invitaciones.refetch()} />;
  if (invitaciones.data.invitaciones.length === 0) {
    return <Vacio titulo="Aún no hay invitaciones">Crea una arriba y manda el enlace a quien quieras invitar.</Vacio>;
  }
  return (
    <>
      <ul className="flex flex-col gap-3">
        {invitaciones.data.invitaciones.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-linea px-4 py-3">
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <p className="font-semibold break-words">{i.correo ?? "Cualquier correo"}</p>
              <p className="text-sm text-tinta-suave">
                Creada {fechaRelativa(i.creadaEn)}
                {i.estado === "pendiente" && ` · caduca el ${fechaLarga(i.caducaEn)}`}
                {i.estado === "usada" && i.usadaEn && ` · usada ${fechaRelativa(i.usadaEn)}${i.usadaPor ? ` por ${i.usadaPor.nombre}` : ""}`}
              </p>
            </div>
            <Etiqueta tono={TONO_ESTADO[i.estado]}>{NOMBRES_ESTADO_INVITACION[i.estado]}</Etiqueta>
            {i.estado === "pendiente" && (
              <Boton variante="sutil" tamano="pequeno" onClick={() => setAAnular(i)} icono={<Ban aria-hidden className="size-4" />}>
                Anular
              </Boton>
            )}
          </li>
        ))}
      </ul>
      <Dialogo
        abierto={aAnular !== null}
        alCerrar={cerrar}
        rol="alertdialog"
        titulo="¿Anular esta invitación?"
        descripcion="El enlace dejará de servir para crear una cuenta. Si hace falta, puedes crear otra."
      >
        {revocar.isError && (
          <p role="alert" className="font-semibold text-peligro">
            {mensajeDeError(revocar.error)}
          </p>
        )}
        <AccionesDialogo>
          <Boton variante="secundario" onClick={cerrar} autoFocus>
            Cancelar
          </Boton>
          <Boton
            variante="peligro"
            cargando={revocar.isPending}
            textoCargando="Anulando…"
            onClick={() => aAnular && revocar.mutate(aAnular.id, { onSuccess: cerrar })}
          >
            Anular
          </Boton>
        </AccionesDialogo>
      </Dialogo>
    </>
  );
}

function ListaCuentas() {
  const cuentas = useCuentas();
  if (cuentas.isPending) {
    return (
      <Cargando>
        <Hueco className="h-24" />
      </Cargando>
    );
  }
  if (cuentas.isError) return <ErrorCarga error={cuentas.error} reintentar={() => cuentas.refetch()} />;
  return (
    // En móvil la tabla se desplaza dentro de su caja (no la página). La caja se puede enfocar para desplazarla con
    // el teclado.
    <div role="region" aria-label="Cuentas de LTECH (se desplaza en horizontal)" tabIndex={0} className="-mx-1 overflow-x-auto rounded-lg px-1">
      <table className="w-full min-w-[34rem] text-left">
        <caption className="sr-only">Cuentas de LTECH</caption>
        <thead className="text-sm text-tinta-suave">
          <tr>
            <th scope="col" className="py-2 pr-4 font-semibold">Nombre</th>
            <th scope="col" className="py-2 pr-4 font-semibold">Correo</th>
            <th scope="col" className="py-2 pr-4 font-semibold">Alta</th>
            <th scope="col" className="py-2 font-semibold">Último uso</th>
          </tr>
        </thead>
        <tbody>
          {cuentas.data.usuarios.map((u) => (
            <tr key={u.id} className="border-t border-linea">
              <td className="py-3 pr-4">
                {u.nombre}
                {u.rol === "admin" && (
                  <span className="ml-2">
                    <Etiqueta tono="acento">Admin</Etiqueta>
                  </span>
                )}
              </td>
              <td className="py-3 pr-4 break-words text-tinta-suave">{u.correo}</td>
              <td className="py-3 pr-4 whitespace-nowrap">{fechaLarga(u.creadoEn)}</td>
              <td className="py-3 whitespace-nowrap">{u.ultimoUso ? fechaRelativa(u.ultimoUso) : "Nunca"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Administración (ADR 0016): invitar y ver quién tiene cuenta. Nada del contenido de nadie: ni sus idiomas, ni sus
 * sesiones, ni su progreso. Si la cuenta no es admin, la API responde 403 y se enseña su mensaje.
 */
export function PantallaAdmin() {
  return (
    <Pagina>
      <div className="flex flex-col gap-2">
        <h1 className="titulo text-4xl">Administración</h1>
        <p className="leading-relaxed text-tinta-suave">
          Invita a otras personas y mira quién tiene cuenta. No ves su contenido: ni sus sesiones, ni sus mensajes, ni su
          progreso.
        </p>
      </div>
      <section className="flex flex-col gap-5">
        <h2 className="titulo flex items-center gap-2 text-2xl">
          <MailPlus aria-hidden className="size-5 text-tinta-suave" />
          Invitaciones
        </h2>
        <FormularioInvitacion />
        <ListaInvitaciones />
      </section>
      <section className="flex flex-col gap-5">
        <h2 className="titulo flex items-center gap-2 text-2xl">
          <Users aria-hidden className="size-5 text-tinta-suave" />
          Cuentas
        </h2>
        <ListaCuentas />
      </section>
    </Pagina>
  );
}
