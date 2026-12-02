/**
 * Política de contraseñas nuevas: longitud, lista local de contraseñas filtradas, palabras obvias de LTECH y
 * de los idiomas, datos de la propia cuenta y secuencias triviales. Sin servicios externos: la lista viaja con
 * la API (datos/contrasenas-filtradas.txt.gz, ver datos/LEEME.md).
 *
 * Solo se aplica al fijar una contraseña (alta y, más adelante, cambio), nunca al entrar.
 */
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

export const LONGITUD_MINIMA_CONTRASENA = 12;
export const LONGITUD_MAXIMA_CONTRASENA = 200;
export const MENSAJE_CONTRASENA_COMUN = "Esta contraseña es demasiado común o aparece en filtraciones. Elige otra.";
export const MENSAJE_CONTRASENA_PERSONAL = "La contraseña no puede contener tu nombre ni tu correo. Elige otra.";

/** La lista está fuera de src/ para que sirva igual con tsx (src/) que empaquetada (dist/). */
const LISTA = new URL("../datos/contrasenas-filtradas.txt.gz", import.meta.url);

/**
 * Forma comparable: sin acentos ni diacríticos («contraseña» = «contrasena»), en minúsculas y con las
 * variantes de ancho o compatibilidad de Unicode unificadas. La lista se guarda ya así.
 */
export function normalizar(texto: string): string {
  return texto.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

let filtradas: Set<string> | null = null;

/** Carga la lista una sola vez. El servidor la llama al arrancar para fallar pronto si falta. */
export function cargarListaContrasenas(): Set<string> {
  filtradas ??= new Set(gunzipSync(readFileSync(LISTA)).toString("utf8").split("\n").filter(Boolean));
  return filtradas;
}

/**
 * Palabras que nadie debería usar de base en LTECH: la propia palabra «contraseña», la marca, el tutor y los
 * idiomas. Una contraseña cuyo núcleo (sin números ni signos al principio o al final) se compone solo de estas
 * palabras se rechaza: «Contraseña2024!», «english12345», «ltechltech99».
 */
const PALABRAS_OBVIAS = [
  "contrasena", "password", "passw", "clave", "secreto", "acceso", "entrar", "usuario", "admin", "administrador",
  "ltech", "tutor", "profesor", "profe", "teacher", "idioma", "idiomas", "language", "languages", "aprender",
  "learn", "learning", "estudiar", "study", "clase", "leccion", "lesson", "vocabulario", "vocabulary", "grammar",
  "gramatica", "ingles", "english", "italiano", "italian", "frances", "french", "francais", "aleman", "german",
  "deutsch", "espanol", "spanish", "irlanda", "ireland", "dublin", "london", "londres",
  "hola", "hello", "holamundo", "helloworld", "qwerty", "asdf", "welcome", "bienvenido", "bienvenida",
  "mipassword", "micontrasena", "mypassword",
];

/** Sustituciones habituales de letras por números o signos («c0ntr4s3ña»). */
const LEET: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s", "!": "i" };

/** ¿Se puede partir `texto` entero en palabras de `palabras`? */
function soloPalabras(texto: string, palabras: readonly string[]): boolean {
  if (!texto) return false;
  const llega = new Array<boolean>(texto.length + 1).fill(false);
  llega[0] = true;
  for (let i = 0; i < texto.length; i++) {
    if (!llega[i]) continue;
    for (const palabra of palabras) if (texto.startsWith(palabra, i)) llega[i + palabra.length] = true;
  }
  return llega[texto.length] ?? false;
}

function esObvia(normalizada: string): boolean {
  // El núcleo: sin números, espacios ni signos alrededor; luego, sin separadores dentro y sin «leet».
  const nucleo = normalizada.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "");
  const sinLeet = [...nucleo].map((c) => LEET[c] ?? c).join("");
  const candidatos = [nucleo, nucleo.replace(/[^\p{L}]+/gu, ""), sinLeet.replace(/[^\p{L}]+/gu, "")];
  return candidatos.some((c) => soloPalabras(c, PALABRAS_OBVIAS));
}

const SECUENCIAS = ["0123456789", "abcdefghijklmnopqrstuvwxyz", "qwertyuiop", "asdfghjkln", "zxcvbnm", "1qaz2wsx3edc4rfv5tgb6yhn7ujm8ik9ol0p"];

/**
 * Uno o dos caracteres, un trozo repetido («inglesingles», «abcabcabcabc») o una secuencia de teclado o de
 * abecedario («qwertyuiopas», «987654321098»).
 */
function esTrivial(normalizada: string): boolean {
  if (new Set(normalizada).size <= 2) return true;
  // Una cadena es un trozo repetido si vuelve a aparecer dentro de sí misma duplicada.
  if ((normalizada + normalizada).indexOf(normalizada, 1) < normalizada.length) return true;
  const veces = Math.ceil(normalizada.length / 10) + 2;
  return SECUENCIAS.some((s) => {
    const vuelta = s.repeat(veces);
    return vuelta.includes(normalizada) || [...vuelta].reverse().join("").includes(normalizada);
  });
}

/**
 * Trozos de la cuenta que no pueden aparecer en la contraseña: el correo, su parte local y las palabras de 4
 * letras o más de esta y del nombre («Lucía Martín» → «lucia», «martin»).
 */
function trozosPersonales(correo: string, nombre: string): string[] {
  const email = normalizar(correo);
  const local = email.split("@")[0] ?? "";
  const palabras = [email, local, ...local.split(/[^\p{L}\p{N}]+/u), ...normalizar(nombre).split(/[^\p{L}\p{N}]+/u)];
  return [...new Set(palabras.filter((p) => p.length >= 4))];
}

export type Cuenta = { correo: string; nombre: string };

/** Qué falla en una contraseña nueva, o null si vale. El mensaje se enseña tal cual en la web. */
export function problemaContrasenaNueva(contrasena: string, cuenta: Cuenta): string | null {
  if (contrasena.length < LONGITUD_MINIMA_CONTRASENA) {
    return `La contraseña debe tener al menos ${LONGITUD_MINIMA_CONTRASENA} caracteres.`;
  }
  if (contrasena.length > LONGITUD_MAXIMA_CONTRASENA) {
    return `La contraseña no puede pasar de ${LONGITUD_MAXIMA_CONTRASENA} caracteres.`;
  }
  const normalizada = normalizar(contrasena);
  if (esTrivial(normalizada) || esObvia(normalizada) || cargarListaContrasenas().has(normalizada)) {
    return MENSAJE_CONTRASENA_COMUN;
  }
  const compacta = normalizada.replace(/[^\p{L}\p{N}]+/gu, "");
  const personales = trozosPersonales(cuenta.correo, cuenta.nombre);
  if (personales.some((t) => normalizada.includes(t) || compacta.includes(t.replace(/[^\p{L}\p{N}]+/gu, "")))) {
    return MENSAJE_CONTRASENA_PERSONAL;
  }
  return null;
}
