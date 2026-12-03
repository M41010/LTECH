"use client";

import { useQueryClient } from "@tanstack/react-query";
import { LogOut, MonitorSmartphone, ShieldCheck, UserRound } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";
import { useSalir, useSalirDeTodo, useYo } from "@/cliente/consultas";
import { anunciarSalida, RUTAS } from "@/cliente/navegacion";
import { Boton } from "./Boton";
import { AccionesDialogo, Dialogo } from "./Dialogo";
import { Hueco, mensajeDeError } from "./Estados";

/** Marca de la web: el nombre en la serifa, con el punto del acento. */
export function Marca() {
  return (
    <span className="titulo text-2xl leading-none">
      ltech<span className="text-acento">.</span>
    </span>
  );
}

/** Botones de la cabecera: 44 × 44 px como mínimo (en móvil solo se ve el icono). */
const CLASES_BOTON_CABECERA =
  "inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-lg px-3 text-sm font-semibold text-tinta-suave transition-colors hover:bg-hundido hover:text-tinta disabled:opacity-60";

/**
 * Marco de las páginas con sesión: cabecera con la marca, tu cuenta (con tu nombre), «Admin» si administras LTECH,
 * «Salir» y «Salir en todos» (cierra la sesión en todos los dispositivos, con confirmación). Comprueba la sesión con `GET /api/auth/yo`; si no la hay, el 401 lo
 * recoge `Proveedores` y lleva a «Entrar».
 */
export function MarcoApp({ children }: { children: ReactNode }) {
  const yo = useYo();
  const salir = useSalir();
  const salirDeTodo = useSalirDeTodo();
  const [confirmarTodo, setConfirmarTodo] = useState(false);
  const cliente = useQueryClient();
  const router = useRouter();

  const irAEntrar = () => {
    anunciarSalida();
    cliente.clear();
    router.replace(RUTAS.entrar);
  };

  // Aunque falle (p. ej. la sesión ya había caducado), se sale igual en esta pestaña.
  const alSalir = () => salir.mutate(undefined, { onSettled: irAEntrar });

  const cerrarConfirmacion = () => {
    salirDeTodo.reset();
    setConfirmarTodo(false);
  };

  // Si falla, el diálogo sigue abierto con el error: las demás sesiones podrían seguir abiertas.
  const alSalirDeTodo = () => salirDeTodo.mutate(undefined, { onSuccess: irAEntrar });

  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#contenido"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-superficie focus:px-4 focus:py-2 focus:shadow-lg"
      >
        Saltar al contenido
      </a>
      <header className="border-b border-linea">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-2 px-4 sm:gap-4 sm:px-6">
          <Link href={RUTAS.inicio} className="inline-flex min-h-11 shrink-0 items-center rounded-md" aria-label="LTECH, ir al inicio">
            <Marca />
          </Link>
          <div className="flex min-w-0 items-center gap-0.5 sm:gap-3">
            {yo.data?.usuario.rol === "admin" && (
              // El nombre accesible es el texto que se ve («Admin»): quien usa el control por voz dice lo que lee (WCAG 2.5.3).
              <Link href={RUTAS.admin} className={CLASES_BOTON_CABECERA} title="Administración">
                <ShieldCheck aria-hidden className="size-4" />
                <span className="sr-only md:not-sr-only">Admin</span>
              </Link>
            )}
            {yo.data ? (
              // Sin paréntesis: el nombre visible tiene que formar parte del accesible (WCAG 2.5.3).
              <Link href={RUTAS.cuenta} className={CLASES_BOTON_CABECERA} aria-label={`Tu cuenta: ${yo.data.usuario.nombre}`} title="Tu cuenta">
                <UserRound aria-hidden className="size-4" />
                <span aria-hidden className="hidden max-w-40 truncate sm:inline">
                  {yo.data.usuario.nombre}
                </span>
              </Link>
            ) : yo.isPending ? (
              <Hueco className="hidden h-4 w-24 sm:block" />
            ) : null}
            <button type="button" onClick={alSalir} disabled={salir.isPending} title="Salir" className={CLASES_BOTON_CABECERA}>
              <LogOut aria-hidden className="size-4" />
              {/* En móvil solo el icono: el texto sigue ahí para el lector de pantalla. */}
              <span className="sr-only sm:not-sr-only">{salir.isPending ? "Saliendo…" : "Salir"}</span>
            </button>
            <button
              type="button"
              onClick={() => setConfirmarTodo(true)}
              aria-label="Salir en todos los dispositivos"
              title="Salir en todos los dispositivos"
              className={CLASES_BOTON_CABECERA}
            >
              <MonitorSmartphone aria-hidden className="size-4" />
              <span aria-hidden className="hidden md:inline">
                Salir en todos
              </span>
            </button>
          </div>
        </div>
      </header>
      <Dialogo
        abierto={confirmarTodo}
        alCerrar={cerrarConfirmacion}
        rol="alertdialog"
        titulo="¿Salir en todos los dispositivos?"
        descripcion="Se cerrará tu sesión aquí y en cualquier otro navegador o equipo donde hayas entrado. Úsalo si entraste en un equipo que no es tuyo o crees que alguien más usa tu cuenta."
      >
        {salirDeTodo.isError && (
          <p role="alert" className="font-semibold text-peligro">
            {mensajeDeError(salirDeTodo.error)}
          </p>
        )}
        <AccionesDialogo>
          <Boton variante="secundario" onClick={cerrarConfirmacion} autoFocus>
            Cancelar
          </Boton>
          <Boton
            variante="peligro"
            cargando={salirDeTodo.isPending}
            textoCargando="Cerrando sesiones…"
            icono={<LogOut aria-hidden className="size-4" />}
            onClick={alSalirDeTodo}
          >
            Salir en todos
          </Boton>
        </AccionesDialogo>
      </Dialogo>
      <main id="contenido" tabIndex={-1} className="flex flex-1 flex-col outline-none">
        {children}
      </main>
    </div>
  );
}

/** Ancho y márgenes de una página normal. */
export function Pagina({ children, estrecha = false }: { children: ReactNode; estrecha?: boolean }) {
  return (
    <div className={`mx-auto flex w-full flex-col gap-10 px-4 py-8 sm:px-6 sm:py-12 ${estrecha ? "max-w-3xl" : "max-w-5xl"}`}>
      {children}
    </div>
  );
}
