/**
 * Rutas de la web y la vuelta tras entrar. Lógica pura: se prueba sin navegador.
 *
 * Cuando la API responde 401 en una página protegida, la web manda a `/entrar?volver=<ruta actual>` y, tras
 * entrar, vuelve allí. `volver` viene de la URL, así que se valida: solo rutas internas de esta web (nada de
 * `https://otro.sitio`, `//otro.sitio` ni `javascript:`), para que nadie pueda usar el enlace de entrar
 * para mandar a otro sitio.
 */

export const RUTAS = {
  inicio: "/",
  entrar: "/entrar",
  registro: "/registro",
  cuenta: "/cuenta",
  admin: "/admin",
  nuevoPerfil: "/perfiles/nuevo",
  perfil: (id: string) => `/perfiles/${encodeURIComponent(id)}`,
  errores: (id: string) => `/perfiles/${encodeURIComponent(id)}/errores`,
  repaso: (id: string) => `/perfiles/${encodeURIComponent(id)}/repaso`,
  vocabulario: (id: string) => `/perfiles/${encodeURIComponent(id)}/vocabulario`,
  curriculo: (id: string) => `/perfiles/${encodeURIComponent(id)}/curriculo`,
  progreso: (id: string) => `/perfiles/${encodeURIComponent(id)}/progreso`,
  sesion: (id: string) => `/sesion/${encodeURIComponent(id)}`,
  resumen: (id: string) => `/sesion/${encodeURIComponent(id)}/resumen`,
} as const;

/** Enlace para registrarse con una invitación (lo que el admin copia y manda). */
export function enlaceInvitacion(origen: string, token: string): string {
  return `${origen}${RUTAS.registro}?invitacion=${encodeURIComponent(token)}`;
}

/** Páginas que no piden sesión: un 401 en ellas no lleva a ningún sitio. */
const RUTAS_PUBLICAS = [RUTAS.entrar, RUTAS.registro];

export function esRutaPublica(ruta: string): boolean {
  const camino = ruta.split(/[?#]/)[0] ?? "";
  return RUTAS_PUBLICAS.some((publica) => camino === publica || camino.startsWith(`${publica}/`));
}

/** La ruta de `volver` si es interna y segura; si no, `null`. */
export function volverSeguro(valor: string | null | undefined): string | null {
  if (!valor) return null;
  // Interna: empieza por una sola barra. Fuera barras invertidas (algunos navegadores las tratan como /),
  // caracteres de control y espacios al principio.
  if (!valor.startsWith("/") || valor.startsWith("//")) return null;
  for (const caracter of valor) {
    const codigo = caracter.charCodeAt(0);
    if (caracter === "\\" || codigo < 0x20 || codigo === 0x7f) return null;
  }
  if (esRutaPublica(valor)) return null;
  return valor;
}

/** `/entrar`, con la ruta a la que volver si no es la de inicio. */
export function rutaEntrar(volver?: string | null): string {
  const segura = volverSeguro(volver);
  return segura && segura !== RUTAS.inicio ? `${RUTAS.entrar}?volver=${encodeURIComponent(segura)}` : RUTAS.entrar;
}

/** A dónde ir tras entrar o crear la cuenta. */
export function destinoTrasEntrar(volver: string | null | undefined): string {
  return volverSeguro(volver) ?? RUTAS.inicio;
}

/**
 * Al salir (o borrar la cuenta) la web vacía la caché y va a «Entrar»; mientras tanto, las consultas que siguen en
 * pantalla se vuelven a pedir y dan 401. Sin esto, ese 401 mandaba a `/entrar?volver=<la página de la que se salía>`.
 * Durante unos segundos tras anunciar la salida, un 401 no redirige: ya se está yendo a «Entrar».
 */
const MS_SALIDA = 3000;
let saliendoHasta = 0;

export function anunciarSalida(ahora: number = Date.now()): void {
  saliendoHasta = ahora + MS_SALIDA;
}

export function estaSaliendo(ahora: number = Date.now()): boolean {
  return ahora < saliendoHasta;
}
