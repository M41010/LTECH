/**
 * Ayudas para las pruebas de componentes (jsdom): pintar con un cliente de TanStack Query nuevo y simular
 * la API con un `fetch` falso que responde por método y ruta.
 *
 * Los módulos de Next (`next/navigation`, `next/link`) se simulan en cada archivo de pruebas con `vi.mock`
 * porque fuera de Next no hay router.
 */
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, configure, render } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, vi } from "vitest";
import { crearCliente } from "@/componentes/Proveedores";

/*
 * Plazos de las pruebas de componentes. Nada de lo que esperan depende del tiempo: el `fetch` falso responde al
 * momento y los `findBy…`/`waitFor` esperan a que React pinte. Pero los plazos por defecto (1 s para `findBy…`, 5 s
 * por prueba) son de reloj, y una prueba de jsdom que tarda 1–1,5 s con la máquina libre (escribir con `userEvent`,
 * consultas por rol) pasa de 5 s con la máquina cargada (otra suite en paralelo): fallaba sin motivo, y la prueba
 * cortada seguía escribiendo en el documento de la siguiente («sAtnaante» en el campo Nombre) y la hacía fallar
 * también. Estos plazos solo sirven para no colgarse si algo no llega nunca.
 */
configure({ asyncUtilTimeout: 10_000 });
vi.setConfig({ testTimeout: 30_000 });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

export function pintar(elemento: ReactElement) {
  const cliente = crearCliente();
  // En las pruebas, un fallo se enseña a la primera.
  cliente.setDefaultOptions({ queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } });
  return { cliente, ...render(<QueryClientProvider client={cliente}>{elemento}</QueryClientProvider>) };
}

export const json = (cuerpo: unknown, estado = 200, cabeceras: Record<string, string> = {}) =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers: { "Content-Type": "application/json", ...cabeceras } });

type Respuesta = Response | (() => Response | Promise<Response>);

/**
 * La URL sin el parámetro `zona`: es la zona horaria del navegador, que cambia según la máquina que pasa las pruebas
 * (`/api/perfiles?zona=Europe%2FMadrid` → `/api/perfiles`).
 */
export function sinZona(url: string): string {
  const [ruta, query = ""] = url.split("?");
  const parametros = new URLSearchParams(query);
  parametros.delete("zona");
  const resto = parametros.toString();
  return resto ? `${ruta}?${resto}` : (ruta ?? "");
}

/**
 * `fetch` falso: `{ "GET /api/auth/estado-registro": json({ abierto: true }) }`. Una ruta sin respuesta
 * da 404 con el formato de la API. Devuelve el `vi.fn` para comprobar las llamadas. La clave no lleva `zona`
 * (`sinZona`).
 */
export function simularApi(rutas: Record<string, Respuesta>) {
  const fetchFalso = vi.fn(async (url: string, init?: RequestInit) => {
    const clave = `${init?.method ?? "GET"} ${sinZona(url)}`;
    const respuesta = rutas[clave];
    if (!respuesta) return json({ error: { codigo: "no_encontrado", mensaje: `Sin simular: ${clave}` } }, 404);
    return typeof respuesta === "function" ? respuesta() : respuesta.clone();
  });
  vi.stubGlobal("fetch", fetchFalso);
  return fetchFalso;
}

/** Cuerpo JSON de la llamada número `n` al fetch falso. */
export function cuerpoDeLlamada(fetchFalso: ReturnType<typeof simularApi>, n: number): unknown {
  const init = fetchFalso.mock.calls[n]?.[1];
  return init?.body ? JSON.parse(String(init.body)) : undefined;
}
