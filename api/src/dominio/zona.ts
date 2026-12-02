/**
 * Zona horaria del usuario (IANA, `Europe/Madrid`) para contar días de calendario: la racha, la actividad por día
 * y las semanas del panel de progreso. Lógica pura, sin base de datos.
 */
import { ZONA_POR_DEFECTO } from "@nucleo/progreso";
import { z } from "zod";

/**
 * Solo nombres IANA (`Area/Ciudad`, `UTC`, `Etc/GMT+5`). Nada de desplazamientos sueltos (`+01:00`) ni
 * abreviaturas: PostgreSQL los interpreta con el signo POSIX (al revés que ISO) y no coincidirían con el navegador.
 */
const FORMA_IANA = /^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+){0,2}$/;

/** Si `zona` es un nombre IANA que conoce el ICU de Node. PostgreSQL la vuelve a comprobar al usarla. */
export function esZonaHoraria(zona: string): boolean {
  if (zona.length > 64 || !FORMA_IANA.test(zona)) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: zona });
    return true;
  } catch {
    return false;
  }
}

export const MENSAJE_ZONA = "La zona horaria debe ser un nombre IANA, como «Europe/Madrid».";

/** El parámetro `zona` de una query: opcional, con `ZONA_POR_DEFECTO`. */
export const esquemaZona = z
  .string({ error: MENSAJE_ZONA })
  .trim()
  .refine(esZonaHoraria, MENSAJE_ZONA)
  .default(ZONA_POR_DEFECTO);
