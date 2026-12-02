# Contrato de la API (fase 1)

Fuente de verdad entre `api/` y `web/`. Si cambia un endpoint, se cambia aquí en la misma PR.

- Base: `/api` (la web reenvía `/api/*` a la API con un rewrite de Next, así la cookie es del mismo origen).
- JSON en UTF-8. Fechas en ISO 8601 (UTC). Identificadores: UUID en texto.
- Autenticación: cookie `ltech_sesion` (`HttpOnly`, `SameSite=Lax`, `Secure` si `COOKIE_SEGURA=1`, `Path=/`).
- Las peticiones que cambian datos (`POST`, `PUT`, `PATCH`, `DELETE`) deben traer un `Origin` permitido
  (`ORIGENES_PERMITIDOS`); si no, `403 origen_no_permitido`.

## Errores

Siempre con esta forma, y `mensaje` en español, concreto: qué ha pasado y qué hacer.

```json
{ "error": { "codigo": "credenciales_invalidas", "mensaje": "El correo o la contraseña no son correctos. Revísalos e inténtalo otra vez." } }
```

| HTTP | `codigo` (ejemplos) |
|---|---|
| 400 | `datos_invalidos` (con `campos: { [campo]: mensaje }`) |
| 401 | `sin_sesion`, `caducada`, `inactividad`, `credenciales_invalidas` |
| 403 | `origen_no_permitido`, `registro_cerrado` |
| 404 | `no_encontrado` |
| 413 | `datos_invalidos` (el cuerpo pasa de 16 KB) |
| 409 | `correo_en_uso`, `perfil_existente`, `sesion_cerrada` |
| 429 | `demasiados_intentos` (con cabecera `Retry-After`) |
| 502 | `ia_no_disponible`, `ia_respuesta_invalida`, `ia_rechazo` |
| 500 | `error_interno` (nunca con detalles internos) |

## Tipos compartidos

Están en el núcleo (`web/src/lib/tipos.ts`, importable como `@nucleo/tipos`).

```ts
type NivelMcer = "A1" | "A2" | "B1" | "B2" | "C1" | "C2";
type Destreza = "comprension_oral" | "expresion_oral" | "lectura" | "escritura" | "gramatica" | "vocabulario";
type Niveles = Record<Destreza, NivelMcer | null>; // null = sin evaluar (las orales, hasta la fase 2 de voz)
type Modo = "perfeccionamiento" | "desde_cero";
type TipoSesion = "conversacion" | "evaluacion" | "leccion";
type EstadoSesion = "en_curso" | "finalizada" | "analizada" | "fallida";
type EstadoError = "activo" | "superado";

interface Usuario { id: string; correo: string; nombre: string; creadoEn: string }
interface Idioma { codigo: string; nombre: string; nombreNativo: string; modoPorDefecto: Modo; categoriasError: CategoriaError[] }
interface CategoriaError { clave: string; nombre: string; descripcion: string }
interface Perfil {
  id: string; idioma: string; modo: Modo; niveles: Niveles;
  nivelGlobal: NivelMcer | null; fechaUltimaEvaluacion: string | null; evaluacionPendiente: boolean;
  creadoEn: string;
}
interface Mensaje { id: string; orden: number; rol: "usuario" | "tutor"; contenido: string; creadoEn: string }
interface Sesion {
  id: string; perfilId: string; tipo: TipoSesion; estado: EstadoSesion;
  iniciadaEn: string; finalizadaEn: string | null; duracionSegundos: number | null;
  resumen: string | null; tareaManana: string | null;
}
interface ErrorRegistrado {
  id: string; categoria: string; clavePatron: string; dicho: string; correccion: string; explicacion: string;
  vecesVisto: number; primeraVez: string; ultimaVez: string; estado: EstadoError;
}
interface TarjetaVocabulario { id: string; expresion: string; traduccion: string; ejemplo: string; vence: string }
```

## Salud

`GET /api/salud` → `200 { "estado": "ok" }` (comprueba la base de datos) o `503 base_de_datos_no_disponible`.
Sin autenticación.

## Autenticación

| Método y ruta | Cuerpo | Respuesta |
|---|---|---|
| `POST /api/auth/registro` | `{ correo, nombre, contrasena }` | `201 { usuario }` + cookie. `403 registro_cerrado` si `REGISTRO_ABIERTO` no es `1` y ya hay algún usuario. |
| `POST /api/auth/entrar` | `{ correo, contrasena }` | `200 { usuario }` + cookie |
| `POST /api/auth/salir` | — | `204`, borra la cookie y la sesión |
| `GET /api/auth/yo` | — | `200 { usuario }` o `401` |
| `GET /api/auth/estado-registro` | — | `200 { abierto: boolean }` (sin autenticación; la web decide si muestra «Crear cuenta») |

Contraseña: mínimo 12 caracteres, que no esté en la lista de filtradas ni contenga el nombre o el correo.

## Idiomas

`GET /api/idiomas` → `200 { idiomas: Idioma[] }` (solo los activos; con sesión). `categoriasError` lleva primero
las generales (válidas para cualquier idioma) y después las propias del idioma.

## Perfiles

| Método y ruta | Cuerpo | Respuesta |
|---|---|---|
| `GET /api/perfiles` | — | `200 { perfiles: Perfil[] }` |
| `POST /api/perfiles` | `{ idioma, modo? }` (`modo` por defecto, el del idioma) | `201 { perfil, sesion }`: crea el perfil y abre la **evaluación inicial** (sesión `evaluacion`, ya con el primer mensaje del tutor) |
| `GET /api/perfiles/:id` | — | `200 { perfil, erroresFrecuentes: ErrorRegistrado[] (máx. 5 activos), vocabularioPendiente: number, ultimaSesion: Sesion \| null, sesionEnCurso: Sesion \| null }` |
| `GET /api/perfiles/:id/sesiones` | — | `200 { sesiones: Sesion[] }` (las más recientes primero, máx. 50) |
| `GET /api/perfiles/:id/errores?estado=activo\|superado` | — | `200 { errores: ErrorRegistrado[] }` (por `vecesVisto` desc.) |
| `GET /api/perfiles/:id/evaluaciones` | — | `200 { evaluaciones: { id, tipo, niveles, justificacion, creadaEn }[] }` |

## Sesiones

| Método y ruta | Cuerpo | Respuesta |
|---|---|---|
| `POST /api/sesiones` | `{ perfilId, tipo: "conversacion" \| "evaluacion" }` | `201 { sesion, mensajes: Mensaje[] }` con el saludo del tutor. `409 sesion_cerrada` no aplica; si ya hay una en curso del mismo perfil se devuelve esa (`200`). |
| `GET /api/sesiones/:id` | — | `200 { sesion, mensajes: Mensaje[], analisis: Analisis \| null }` |
| `POST /api/sesiones/:id/mensajes` | `{ contenido }` (1–4000 caracteres) | **SSE** (`text/event-stream`), ver abajo |
| `POST /api/sesiones/:id/finalizar` | — | `200 { sesion, analisis: Analisis }` (conversación) o `200 { sesion, evaluacion }` (evaluación). Tarda: la web muestra un estado de espera. |
| `DELETE /api/sesiones/:id` | — | `204` (borra la sesión, sus mensajes y su análisis; los contadores de errores no se recalculan) |

### Streaming de la respuesta del tutor (SSE)

```
event: delta
data: {"texto":"Great, "}

event: delta
data: {"texto":"so tell me…"}

event: fin
data: {"mensajeUsuario": Mensaje, "mensajeTutor": Mensaje}

event: error
data: {"codigo":"ia_no_disponible","mensaje":"…"}
```

Siempre termina con `fin` o `error`. El mensaje del usuario se guarda antes de llamar a la IA; si la IA falla,
el usuario puede reenviar.

Cabeceras de la respuesta: `Content-Type: text/event-stream; charset=utf-8` y `Cache-Control: no-cache,
no-transform` (sin `no-transform`, la compresión del servidor de Next.js puede retener los trozos y la respuesta
llegaría de golpe al final). Si la petición falla antes de empezar el streaming (sesión cerrada, datos no válidos,
sin sesión…), la respuesta es un error JSON normal con su código HTTP, no SSE.

### Análisis (respuesta de `finalizar` y de `GET /api/sesiones/:id`)

```ts
interface Analisis {
  resumen: string;               // en español
  tareaManana: string;           // en español
  puntosFuertes: string[];
  errores: {                     // los detectados en esta sesión
    clavePatron: string; categoria: string; dicho: string; correccion: string; explicacion: string;
    gravedad: "menor" | "repetido" | "cambia_sentido"; nuevo: boolean;
  }[];
  expresionesNuevas: { expresion: string; traduccion: string; ejemplo: string }[];
  erroresSuperados: string[];    // clavePatron de los que han pasado a superado con esta sesión
}
```

### Evaluación (respuesta de `finalizar` en una sesión `evaluacion`)

```ts
interface Evaluacion { id: string; tipo: "inicial" | "reevaluacion"; niveles: Niveles; justificacion: string; creadaEn: string }
```
