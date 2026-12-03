# Contrato de la API

Fuente de verdad entre `api/`, `web/` y `movil/`. Si cambia un endpoint, se cambia aquí en la misma PR.

- Base: `/api` (la web reenvía `/api/*` a la API con un rewrite de Next, así la cookie es del mismo origen).
- JSON en UTF-8. Fechas en ISO 8601 (UTC). Identificadores: UUID en texto.
- Autenticación de la web: cookie `ltech_sesion` (`HttpOnly`, `SameSite=Lax`, `Path=/`). Con `COOKIE_SEGURA=1` (HTTPS) se
  llama `__Host-ltech_sesion` y lleva `Secure`; la cookie sin prefijo no vale. Nada en la web depende del nombre.
- Autenticación de la app: `Authorization: Bearer <token>`, con el token que devuelve `POST /api/auth/entrar` con
  `cliente: "movil"` ([ADR 0014](decisiones/0014-sesiones-de-la-app.md)). Cada sesión solo vale por su vía (un token de
  la app en la cookie, o uno de la web como `Bearer`, es `401 caducada`). Cookie y `Bearer` a la vez:
  `400 autenticacion_ambigua`.
- Las peticiones que cambian datos (`POST`, `PUT`, `PATCH`, `DELETE`) deben traer un `Origin` permitido
  (`ORIGENES_PERMITIDOS`); si no, `403 origen_no_permitido`. Excepto las de la app: con `Authorization: Bearer` y sin
  ninguna cabecera `Cookie` no se comprueba (no hay credenciales que el navegador mande solo, así que no hay CSRF), y
  `POST /api/auth/entrar` y `POST /api/auth/registro` con `cliente: "movil"` y sin cookies tampoco.

## Errores

Siempre con esta forma, y `mensaje` en español, concreto: qué ha pasado y qué hacer.

```json
{ "error": { "codigo": "credenciales_invalidas", "mensaje": "El correo o la contraseña no son correctos. Revísalos e inténtalo otra vez." } }
```

| HTTP | `codigo` (ejemplos) |
|---|---|
| 400 | `datos_invalidos` (con `campos: { [campo]: mensaje }`), `audio_invalido` (grabación vacía o ilegible), `autenticacion_ambigua` (cookie y `Bearer` a la vez) |
| 401 | `sin_sesion`, `caducada`, `inactividad`, `credenciales_invalidas` |
| 403 | `origen_no_permitido`, `registro_cerrado` (hace falta invitación), `invitacion_no_valida` (no existe, usada, anulada o caducada; el mensaje dice cuál), `invitacion_otro_correo`, `token_primera_cuenta` (falta o no vale `TOKEN_PRIMERA_CUENTA`), `solo_admin` (`/api/admin/*` con una cuenta que no es admin), `contrasena_incorrecta` (la contraseña actual en `/api/cuenta`; con `campos`) |
| 404 | `no_encontrado` (también si el recurso es de otro usuario o el id no es un UUID) |
| 413 | `datos_invalidos` (el cuerpo pasa de 16 KB), `audio_demasiado_grande` (pasa de `VOZ_MAX_MB_AUDIO`), `audio_demasiado_largo` (pasa de la duración máxima del servicio de voz) |
| 415 | `audio_invalido` (el `Content-Type` no es de audio o el contenido no es un audio que se pueda leer), `datos_invalidos` (el JSON no viene en UTF-8) |
| 409 | `correo_en_uso`, `ultimo_admin`, `invitacion_usada`, `perfil_existente`, `evaluacion_pendiente`, `reevaluacion_no_pendiente`, `sesion_cerrada`, `sesion_ocupada`, `sesion_vacia`, `limite_mensajes`, `tarjeta_ya_repasada`, `sin_unidad`, `sin_texto_para_leer`, `voz_no_disponible` (la voz no está para el idioma del perfil) |
| 429 | `demasiados_intentos` (con cabecera `Retry-After`; al entrar, con el código de la primera cuenta y con la contraseña actual en `/api/cuenta`); `demasiadas_peticiones` (más de 30 peticiones por minuto desde una IP a `POST /api/auth/*`, con `Retry-After` en segundos; ADR 0019); `cuota_ia_agotada` (el usuario ha llegado a `IA_LLAMADAS_DIARIAS` llamadas a la IA hoy; `Retry-After` hasta las 00:00 UTC); `ia_ocupada` (ya tiene `IA_CONCURRENCIA_POR_USUARIO` llamadas a la IA en marcha; `Retry-After: 5`); `cuota_voz_agotada` (`VOZ_PETICIONES_DIARIAS` usos de la voz hoy, con `Retry-After`); `voz_ocupada` (ya tiene dos peticiones de voz en marcha; `Retry-After: 3`) |
| 502 | `ia_no_disponible` (el proveedor no responde, límite de uso, clave o modelo no válidos), `ia_respuesta_invalida` (respuesta cortada o con un formato que no valida), `ia_rechazo` (el modelo se niega a responder), `voz_no_disponible` (el servicio de voz no responde o falla) |
| 503 | `voz_no_disponible` (la voz no está activada: sin `VOZ_URL`), `voz_ocupada` (el servicio de voz está con otro audio; `Retry-After: 5`), `base_de_datos_no_disponible` (`GET /api/salud`; y, con `Retry-After: 5`, cuando no se puede comprobar un límite —intentos de entrar, del código de la primera cuenta y de la contraseña actual, llamadas a la vez a la IA o a la voz, turno de una sesión— porque la base de datos no responde: la API no deja pasar nada sin contarlo, ADR 0019; y en cualquier ruta si el pool no da una conexión en 3 s, también con `Retry-After: 5`) |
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

type Rol = "admin" | "alumno";                     // ADR 0016
type EstadoInvitacion = "pendiente" | "usada" | "revocada" | "caducada";

interface Usuario { id: string; correo: string; nombre: string; rol: Rol; creadoEn: string }
interface CuentaAdmin extends Usuario { ultimoUso: string | null }   // la lista del admin
interface Invitacion {
  id: string; correo: string | null;            // con correo, solo vale para ese
  estado: EstadoInvitacion; creadaEn: string; caducaEn: string;
  usadaEn: string | null; usadaPor: { id: string; nombre: string } | null;
}                                               // nunca lleva el token
interface Idioma { codigo: string; nombre: string; nombreNativo: string; modoPorDefecto: Modo; categoriasError: CategoriaError[] }
interface CategoriaError { clave: string; nombre: string; descripcion: string }
interface Perfil {
  id: string; idioma: string; modo: Modo; niveles: Niveles;
  nivelGlobal: NivelMcer | null; fechaUltimaEvaluacion: string | null; evaluacionPendiente: boolean;
  reevaluacionPendiente: boolean;          // toca la reevaluación periódica, ver «Reevaluación»
  proximaReevaluacion: string | null;      // desde cuándo toca (con el aplazamiento); null sin ninguna evaluación
  unidadActual: UnidadActual | null;       // null si el idioma no tiene currículo
  sesionRecomendada: SesionRecomendada;    // «la sesión de hoy», ver «Currículo»
  creadoEn: string;
}
type EstadoUnidad = "pendiente" | "en_curso" | "completada";
interface UnidadResumen { id: string; clave: string; nivel: NivelMcer; titulo: string }
interface UnidadActual extends UnidadResumen { estado: EstadoUnidad }
interface UnidadCurriculo extends UnidadResumen { orden: number; objetivos: string[]; estado: EstadoUnidad }
interface SesionRecomendada { tipo: TipoSesion; unidad: UnidadResumen | null } // unidad solo en "leccion"
interface Mensaje {
  id: string; orden: number; rol: "usuario" | "tutor"; contenido: string; creadoEn: string;
  origen: "texto" | "voz";       // "voz": el alumno lo dictó (siempre "texto" en los del tutor)
}
interface Capacidades { voz: boolean }
interface PalabraDudosa { palabra: string; confianza: number }   // confianza 0–1 del reconocimiento
interface Transcripcion { texto: string; confianzaMedia: number; palabrasDudosas: PalabraDudosa[] }
interface Sesion {
  id: string; perfilId: string; tipo: TipoSesion; estado: EstadoSesion;
  iniciadaEn: string; finalizadaEn: string | null; duracionSegundos: number | null;
  resumen: string | null; tareaManana: string | null;
}
interface ErrorRegistrado {
  id: string; categoria: string; clavePatron: string; dicho: string; correccion: string; explicacion: string;
  vecesVisto: number; primeraVez: string; ultimaVez: string; estado: EstadoError;
}
type EstadoTarjeta = "nueva" | "aprendiendo" | "repaso" | "reaprendiendo"; // FSRS, ADR 0009
interface TarjetaVocabulario {
  id: string; expresion: string; traduccion: string; ejemplo: string; estado: EstadoTarjeta;
  vence: string;                 // cuándo toca repasarla
  estabilidad: number; dificultad: number; ultimoRepaso: string | null; repeticiones: number; lapsos: number; // estado FSRS
  creadaEn: string;
}
```

## Salud

`GET /api/salud` → `200 { "estado": "ok" }` (comprueba la base de datos) o `503 base_de_datos_no_disponible`.
Sin autenticación.

## Autenticación

| Método y ruta | Cuerpo | Respuesta |
|---|---|---|
| `POST /api/auth/registro` | `{ correo, nombre, contrasena, invitacion?, tokenPrimeraCuenta?, cliente? }` (`"web"` por defecto o `"movil"`) | Web: `201 { usuario }` + cookie. App (`cliente: "movil"`): `201 { usuario, token }`, sin cookie y sin necesidad de `Origin` si no trae cookies, como al entrar ([ADR 0017](decisiones/0017-altas-desde-la-app.md)). Ver «Altas» abajo. `403 registro_cerrado` si hace falta invitación y no la trae (sin calcular nada); `403 invitacion_no_valida` / `invitacion_otro_correo` / `token_primera_cuenta`; `409 correo_en_uso`. |
| `POST /api/auth/entrar` | `{ correo, contrasena, cliente? }` (`"web"` por defecto o `"movil"`) | Web: `200 { usuario }` + cookie. App (`cliente: "movil"`): `200 { usuario, token }`, sin cookie y sin necesidad de `Origin` (si no trae cookies); el token se manda después como `Authorization: Bearer`. Si la petición traía una sesión (cookie o `Bearer`), esa sesión se cierra (igual al registrarse). `429 demasiados_intentos` según el límite de intentos (ADR 0010). |
| `POST /api/auth/salir` | — | `204`: cierra la sesión de la petición (cookie o `Bearer`) y borra la cookie |
| `POST /api/auth/salir-de-todo` | — | `204`: cierra **todas** las sesiones del usuario (en todos los dispositivos, esta incluida) y borra la cookie. `401` sin sesión. |
| `GET /api/auth/yo` | — | `200 { usuario }` o `401` |
| `GET /api/auth/estado-registro` | — | `200 { abierto: boolean, primeraCuenta: boolean, pideToken: boolean }` (sin autenticación). `abierto`: cualquiera puede crear cuenta sin nada más; `primeraCuenta`: aún no hay ninguna; `pideToken`: la primera necesita `TOKEN_PRIMERA_CUENTA`. Con una invitación se puede crear cuenta aunque `abierto` sea `false`. |
| `POST /api/auth/invitacion` | `{ invitacion }` | `200 { invitacion: { correo: string | null, caducaEn } }` si se puede usar; si no, `403 invitacion_no_valida` con el motivo. Sin autenticación. La web lo pregunta antes de enseñar el formulario. |

Las peticiones que cambian algo en `/api/auth/*` (`POST`) pasan antes por un escudo en memoria: como mucho 30 por minuto
desde una misma IP (con ráfagas cortas permitidas); por encima, `429 demasiadas_peticiones` con `Retry-After`, sin llegar
a la base de datos. Los `GET` (`yo`, `estado-registro`) no cuentan. El límite de intentos sigue mandando ([ADR 0019](decisiones/0019-limites-en-la-base-de-datos.md)).

Duración: la sesión caduca tras 30 días sin uso y, siempre, a los 90 días de entrar, tanto la de la web como la de la
app (plazos por tipo, ADR 0014). El 401 lleva el motivo: `sin_sesion`, `caducada` o `inactividad`.

Contraseña: mínimo 12 caracteres, que no esté en la lista de filtradas ni contenga el nombre o el correo.

### Altas ([ADR 0016](decisiones/0016-varios-usuarios.md))

- **Primera cuenta** (no hay ninguna): es `admin`. Si `TOKEN_PRIMERA_CUENTA` está definido, exige `tokenPrimeraCuenta`
  igual a ese valor (o una `invitacion` válida creada desde la consola); si no, `403 token_primera_cuenta` con el
  campo `tokenPrimeraCuenta`. Los intentos cuentan en el límite de entrar (5 fallos desde una IP → `429`).
- **`REGISTRO_ABIERTO=1`**: cualquiera crea una cuenta `alumno`. Si trae `invitacion`, se comprueba y se usa.
- **`REGISTRO_ABIERTO=0`** (por defecto): solo con `invitacion` (el token del enlace `/registro?invitacion=…`). De un solo
  uso: se marca usada en la misma transacción del alta. Si va atada a un correo, `correo` tiene que ser ese.

## Idiomas

`GET /api/idiomas` → `200 { idiomas: Idioma[] }` (solo los activos; con sesión). `categoriasError` lleva primero
las generales (válidas para cualquier idioma) y después las propias del idioma.

## Perfiles

| Método y ruta | Cuerpo | Respuesta |
|---|---|---|
| `GET /api/perfiles?zona=` | — | `200 { perfiles: PerfilConRacha[] }`: cada perfil con su `racha` (ver «Progreso»). `zona`: zona horaria IANA del usuario (por defecto `Europe/Dublin`); `400 datos_invalidos` (campo `zona`) si no es válida. |
| `POST /api/perfiles` | `{ idioma, modo? }` (`modo` por defecto, el del idioma) | `201 { perfil, sesion, mensajes: Mensaje[] }`: crea el perfil (con la primera unidad del currículo en curso) y abre la **evaluación inicial** (sesión `evaluacion`, ya con el primer mensaje del tutor en `mensajes`). `400` si el idioma no existe o no está activo; `409 perfil_existente` si ya hay uno de ese idioma. Si la IA falla al saludar (`502`), el perfil queda creado y la evaluación se abre después con `POST /api/sesiones`. |
| `GET /api/perfiles/:id?zona=` | — | `200 { perfil, erroresFrecuentes: ErrorRegistrado[] (máx. 5 activos), vocabularioPendiente: number, ultimaSesion: Sesion \| null, sesionEnCurso: Sesion \| null, racha: Racha }`. `racha` y `zona`, como en la lista. `vocabularioPendiente`: tarjetas que vencen ya (`vence <= ahora`, el mismo criterio que `…/tarjetas/pendientes`); `ultimaSesion`: la más reciente que no está en curso. |
| `GET /api/perfiles/:id/curriculo` | — | `200 { unidadActualId: string \| null, unidades: UnidadCurriculo[] }`: todas las unidades del idioma, en el orden del currículo (por nivel y luego por `orden`), con su estado para el perfil (sin progreso guardado, `pendiente`) y sus objetivos. |
| `PUT /api/perfiles/:id/unidad-actual` | `{ unidadId }` | `200 { perfil }`: elige a mano la unidad actual (ver «Currículo»). `400 datos_invalidos` (campo `unidadId`) si no es un UUID o no es una unidad del idioma del perfil. |
| `POST /api/perfiles/:id/reevaluacion/posponer` | — | `200 { perfil }`: «Recordármelo en una semana» (ver «Reevaluación»). Si ya estaba pospuesta, no cambia nada (`200`). `409 evaluacion_pendiente` si el perfil no tiene ninguna evaluación; `409 reevaluacion_no_pendiente` si aún no toca. |
| `GET /api/perfiles/:id/sesiones` | — | `200 { sesiones: Sesion[] }` (las más recientes primero, máx. 50) |
| `GET /api/perfiles/:id/errores?estado=activo\|superado` | — | `200 { errores: ErrorRegistrado[] }` (por `vecesVisto` desc.; sin `estado`, todos) |
| `GET /api/perfiles/:id/evaluaciones` | — | `200 { evaluaciones: Evaluacion[] }` (las más recientes primero) |
| `GET /api/perfiles/:id/tarjetas/pendientes?limite=20` | — | `200 { tarjetas: TarjetaVocabulario[], total: number }`: las que vencen ya, las más atrasadas primero (`vence`, luego `id`), como mucho `limite` (1–100, por defecto 20); `total` cuenta todas las pendientes. |
| `GET /api/perfiles/:id/tarjetas?busqueda=&pagina=1&porPagina=50` | — | `200 { tarjetas: TarjetaVocabulario[], total, pagina, porPagina }`: todas las del perfil por orden alfabético de `expresion`. `busqueda` (hasta 200 caracteres) filtra por `expresion` o `traduccion`, sin distinguir mayúsculas y con `%` y `_` como texto normal. `pagina` 1–10 000; `porPagina` 1–100 (por defecto 50); `total` cuenta todas las que encajan. |

| `GET /api/perfiles/:id/progreso?zona=&desde=` | — | `200 Progreso`: el panel de progreso (ver «Progreso»). `desde` (`AAAA-MM-DD`, opcional) limita las series del periodo; `400 datos_invalidos` (campos `zona` o `desde`) si no son válidos. |

`Perfil.evaluacionPendiente` es `true` mientras el perfil no tenga ninguna evaluación terminada.

### Reevaluación

Periódica ([ADR 0015](decisiones/0015-reevaluacion-mensual.md); lógica en `web/src/lib/reevaluacion.ts`, núcleo):

- `Perfil.proximaReevaluacion` = `fechaUltimaEvaluacion` + `REEVALUACION_DIAS` (30 por defecto) o, si se pospuso
  más allá, el fin del aplazamiento. `Perfil.reevaluacionPendiente` es `true` desde ese instante (y siempre `false`
  sin ninguna evaluación: entonces falta la inicial).
- Mientras toca, `sesionRecomendada` es `{ tipo: "evaluacion", unidad: null }` (antes que la lección).
- `POST …/reevaluacion/posponer` la aplaza 7 días desde ahora. Terminar cualquier evaluación quita el aplazamiento y
  vuelve a contar el plazo.
- Se puede hacer antes de tiempo: `POST /api/sesiones { tipo: "evaluacion" }` abre una evaluación siempre; si el
  perfil ya tiene alguna, es una reevaluación.
- Borrar la sesión de una reevaluación devuelve los niveles y la fecha de la evaluación anterior (y con ella, el
  plazo): ver «Qué borra `DELETE /api/sesiones/:id`».

### Progreso

Tipos en `web/src/lib/progreso.ts` (`@nucleo/progreso`). Todo se calcula en SQL con columnas en claro: nada cifrado.

- **Días** de calendario en la zona `zona` (IANA, como `Europe/Madrid`; solo nombres, no desplazamientos como
  `+01:00`), con formato `AAAA-MM-DD`. Una sesión cuenta en el día en que **empezó**, en esa zona.
- Solo cuentan las sesiones **analizadas** (`estado: "analizada"`): ni las en curso, ni las que esperan o fallaron
  el análisis. Las evaluaciones también son sesiones.
- **Racha**: días seguidos con al menos una sesión analizada. `actual` cuenta hasta hoy o, si hoy aún no hay
  sesión, hasta ayer (la racha sigue viva hasta que acaba el día); si el último día con sesión es anterior, `0`.

```ts
interface Racha { actual: number; maxima: number; hoy: boolean /* hoy ya hay sesión */; ultimoDia: string | null }
interface PerfilConRacha extends Perfil { racha: Racha }
interface Progreso {
  zona: string; hoy: string; desde: string | null;
  actividad: {
    racha: Racha; totalSesiones: number; totalMinutos: number;              // de siempre
    dias: { dia: string; sesiones: number; minutos: number }[];             // últimos 90 días, hoy incluido, también sin sesiones
  };
  niveles: { fecha: string; tipo: TipoEvaluacion; niveles: Niveles; global: NivelMcer | null }[]; // por fecha
  errores: {
    activos: number; superados: number;                                     // ahora
    semanas: { semana: string /* lunes */; activos: number; superados: number }[];
    categorias: { categoria: string; apariciones: number; errores: number }[];                 // máx. 6
    superadosRecientes: { id: string; clavePatron: string; categoria: string; vecesVisto: number; superadoEn: string }[]; // máx. 5
  };
  vocabulario: {
    total: number; porEstado: Record<EstadoTarjeta, number>;                // ahora
    repasos: number; aciertos: number; tasaAcierto: number | null;          // del periodo; acierto = nota ≥ 3
    repasosPorDia: { dia: string; repasos: number; aciertos: number }[];    // últimos 90 días
  };
}
```

Qué depende de `desde` (el periodo; sin él, todo el historial):

- `niveles`: las evaluaciones del periodo **y la última anterior**, si la hay (el nivel del que se partía).
- `errores.semanas`: una por semana (lunes a domingo, en la zona) desde la de `desde` o la de la creación del perfil,
  la posterior, hasta la actual. Cada una cuenta los errores activos y superados al terminar la semana (la actual,
  ahora). Se calcula con el estado de hoy de cada error (`primera_vez`, `superado_en`): un error que se superó y luego
  volvió cuenta como activo desde su primera vez.
- `errores.categorias` (por apariciones en el periodo), `errores.superadosRecientes` (superados en el periodo) y los
  repasos de `vocabulario` (`repasos`, `aciertos`, `tasaAcierto`).

No dependen del periodo: la racha, los totales de sesiones y minutos, los 90 días de `actividad.dias` y
`vocabulario.repasosPorDia`, y los recuentos de ahora (`errores.activos`/`superados`, tarjetas por estado). Los
repasos de una tarjeta borrada se borran con ella.

### Currículo

Las unidades de cada idioma están en `api/datos/idiomas/<codigo>.json` (ADR 0007). Cada perfil tiene una **unidad
actual** (`Perfil.unidadActual`) y, como mucho, una unidad `en_curso` ([ADR 0012](decisiones/0012-leccion-del-dia.md)):

- Al crear el perfil, la primera unidad del idioma pasa a `en_curso` y a ser la actual.
- Al analizar una lección con los objetivos cumplidos, su unidad pasa a `completada`. Si era la actual, pasa a
  `en_curso` (y a ser la actual) la siguiente sin completar desde el nivel global del perfil o, si en su nivel o por
  encima no queda ninguna, la primera sin completar de cualquier nivel (`unidadTrasCompletar` del núcleo). Si no
  queda ninguna, la actual se queda como está.
- `PUT …/unidad-actual`: la elegida pasa a ser la actual y a `en_curso`, y la que estaba en curso vuelve a
  `pendiente`. Si la elegida ya estaba `completada`, sigue `completada` (repasarla no borra el progreso).

`Perfil.sesionRecomendada` («la sesión de hoy», `recomendarSesion` del núcleo): `evaluacion` mientras
`evaluacionPendiente` o `reevaluacionPendiente`; después, en modo `desde_cero`, `leccion` (con su `unidad`) si la unidad actual no está
`completada`; en el resto (perfeccionamiento, o con la unidad actual completada o sin currículo), `conversacion`.
Es solo una recomendación: cualquier tipo se puede abrir con `POST /api/sesiones`.

## Sesiones

| Método y ruta | Cuerpo | Respuesta |
|---|---|---|
| `POST /api/sesiones` | `{ perfilId, tipo: "conversacion" \| "leccion" \| "evaluacion" }` | `201 { sesion, mensajes: Mensaje[] }` con el saludo del tutor o, en una `leccion`, con la lección del día como primer mensaje (ver abajo). Si ya hay una en curso del mismo perfil (de cualquier tipo) se devuelve esa (`200`). Si la IA falla al saludar o al generar la lección, `502` y no queda ninguna sesión creada. `409 sin_unidad` si se pide una lección y el perfil no tiene unidad actual. |
| `GET /api/sesiones/:id` | — | `200 { sesion, mensajes: Mensaje[], analisis: Analisis \| null, evaluacion: Evaluacion \| null, leccion: ResultadoLeccion \| null }`: `analisis` en una conversación o una lección ya analizadas; `evaluacion` en una evaluación ya finalizada; `leccion` en una lección ya analizada; si no, `null`. |
| `POST /api/sesiones/:id/mensajes` | `{ contenido, origen?, palabrasDudosas? }` (`contenido`: 1–4000 caracteres, no solo espacios; `origen`: `"texto"` (por defecto) o `"voz"`; `palabrasDudosas`: las de la transcripción, como mucho 30, ver «Voz») | **SSE** (`text/event-stream`), ver abajo. Antes de empezar: `409 sesion_cerrada` si la sesión no está en curso, `409 sesion_ocupada` si el tutor aún responde al mensaje anterior (con una sesión ajena siempre `404`, esté ocupada o no), `409 limite_mensajes` si la sesión llega a 200 mensajes. |
| `POST /api/sesiones/:id/finalizar` | — | `200 { sesion, analisis: Analisis }` (conversación), `200 { sesion, analisis: Analisis, leccion: ResultadoLeccion }` (lección) o `200 { sesion, evaluacion: Evaluacion }` (evaluación). Tarda: la web muestra un estado de espera. La sesión deja de admitir mensajes en cuanto se pide. Si la IA falla (`502`), queda en `fallida` y se puede volver a pedir: se reintenta el análisis o la evaluación sin duplicar nada (no se guarda nada hasta que la IA responde bien). Si ya estaba `analizada`, devuelve el resultado guardado (`200`, idempotente). `409 sesion_vacia` si el usuario no ha escrito nada; `409 sesion_ocupada` si el tutor está respondiendo; `409 sesion_cerrada` si otra petición la analizó mientras la IA trabajaba. |
| `DELETE /api/sesiones/:id` | — | `204`. Borra, en una transacción, la sesión y lo que salió de ella (ver abajo). |

### Qué borra `DELETE /api/sesiones/:id`

- La sesión, sus mensajes, su *system prompt*, su resumen y su análisis.
- Su evaluación, si es una sesión `evaluacion`: los niveles del perfil vuelven a los de la evaluación anterior que
  quede (y `fechaUltimaEvaluacion` a la suya, con lo que vuelve a contar el plazo de la reevaluación); si no queda ninguna, a `null` y `evaluacionPendiente: true`.
- Las apariciones de errores de la sesión. Un error que solo aparecía en ella se borra. Los demás toman como
  ejemplo (`dicho`, `correccion`, `explicacion`) la última aparición que les quede y recalculan `vecesVisto`,
  `primeraVez` y `ultimaVez`. (Si esa aparición es anterior a que se guardara su explicación, `explicacion` queda
  vacía.) El estado (`activo`/`superado`) no cambia.
- Las tarjetas de vocabulario creadas en la sesión que **no se han repasado nunca**. Las ya repasadas se conservan
  (son trabajo del alumno, con su historial de repaso) pero dejan de estar enlazadas a la sesión.
- **No** deshace el progreso del currículo: si era una lección que completó su unidad, la unidad sigue `completada`
  y la actual no cambia (se puede volver a ella con `PUT /api/perfiles/:id/unidad-actual`). Ver ADR 0012.

### Lección del día

Una sesión `leccion` trabaja la unidad actual del perfil (se guarda en la sesión al abrirla):

1. Al abrirla, la IA genera la lección (`leccion/vN`, salida estructurada validada con zod) con la unidad, los
   errores activos, el vocabulario que toca repasar y la proporción de español según el nivel. La API la convierte
   en texto legible (subconjunto de Markdown, ver abajo) y la guarda **cifrada** como primer mensaje del tutor.
2. Después, la sesión sigue como una conversación (mismos turnos SSE) con el *system prompt* de la práctica
   guiada (`leccion-practica/vN`): corregir los ejercicios, el diálogo y una producción libre.
3. Al finalizarla, el análisis es el de una conversación (errores, expresiones, resumen, tarea) más el veredicto
   sobre la unidad (`analisis-leccion/vN`), y el currículo avanza si se cumplieron los objetivos (ver «Currículo»).

Formato del primer mensaje (el que pinta la web; nunca se interpreta HTML):

```markdown
## Título de la unidad

**Objetivo:** …

### Explicación
…
### Ejemplos
- *frase* — traducción
### Ejercicios
1. enunciado
<details>
<summary>Soluciones</summary>

1. solución
</details>

### Diálogo para practicar
- **Quién:** réplica
### Tus errores
…
```

### Resultado de una lección (respuesta de `finalizar` y de `GET /api/sesiones/:id`)

```ts
interface ResultadoLeccion {
  unidad: UnidadResumen | null;          // la unidad de la lección (null si ya no está en el currículo)
  objetivosCumplidos: boolean;           // si es true, la unidad pasa a `completada`
  porQue: string;                        // en español
  unidadSiguiente: UnidadResumen | null; // la unidad en curso tras la lección; null si no queda ninguna por hacer
}
```

Va cifrado junto con el análisis (`analisis_sesion.datos`).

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
el usuario puede reenviar. Si reenvía **el mismo texto** y el último mensaje de la sesión es ese mensaje suyo sin
respuesta, se reutiliza (el `mensajeUsuario` del `fin` es el ya guardado, con su `id` y `orden`) en lugar de
guardarlo dos veces. Si escribe otra cosa, se guarda como mensaje nuevo y la IA recibe los dos como uno solo. Si el cliente se
desconecta, la API cancela la llamada a la IA y no guarda la respuesta a medias. Cada 15 s se manda un comentario
SSE (`: latido`) para que ningún proxy cierre la conexión.

### Límites de uso de la IA

Cada llamada a la IA (el saludo o la lección al abrir una sesión o crear un perfil, cada turno y cada `finalizar`) pasa antes
por dos límites por usuario: como mucho `IA_CONCURRENCIA_POR_USUARIO` a la vez (`429 ia_ocupada`) y
`IA_LLAMADAS_DIARIAS` al día UTC (`429 cuota_ia_agotada`, con `Retry-After`). En un turno se comprueban antes de
guardar el mensaje (la respuesta es JSON, no SSE); al abrir, la sesión no llega a crearse; al finalizar, la sesión
no cambia de estado. En `POST /api/perfiles`, el perfil sí queda creado y la evaluación se abre después. En cada
turno, la IA recibe el saludo del tutor y como mucho los últimos `IA_MENSAJES_CONTEXTO` mensajes. Si el cliente
se desconecta mientras se abre o se finaliza una sesión, también se cancela la llamada a la IA.

Cabeceras de la respuesta: `Content-Type: text/event-stream; charset=utf-8`, `X-Accel-Buffering: no` y
`Cache-Control: no-cache, no-transform` (sin `no-transform`, la compresión del servidor de Next.js puede retener los trozos y la respuesta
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
  pronunciacion?: string[];      // en español: notas prudentes sobre las palabras dudosas de la voz (desde analisis/v3;
                                 // vacía sin voz; no está en los análisis anteriores)
}
```

La API ajusta lo que devuelve el modelo antes de guardarlo: `clavePatron` normalizada (minúsculas, `[a-z0-9.-]`,
prefijo del idioma), `categoria` desconocida → `gramatica`, y `nuevo` según lo que de verdad estaba guardado. Las
`expresionesNuevas` se convierten en tarjetas de vocabulario (sin duplicar una expresión que ya exista en el perfil).

### Evaluación (respuesta de `finalizar` en una sesión `evaluacion`)

```ts
interface Evaluacion {
  id: string; tipo: "inicial" | "reevaluacion"; niveles: Niveles; justificacion: string; creadaEn: string;
  comparacion: ComparacionEvaluacion | null;   // solo en las reevaluaciones (desde la fase 4)
}
// no_evaluada: tenía nivel y esta vez no se midió (oral sin voz); sin_datos: no tenía nivel antes
type CambioNivel = "sube" | "igual" | "baja" | "no_evaluada" | "sin_datos";
interface CambioDestreza { antes: NivelMcer | null; ahora: NivelMcer | null; cambio: CambioNivel }
interface ComparacionEvaluacion {
  anteriores: Niveles;                                   // los del perfil al hacer la reevaluación
  destrezas: (CambioDestreza & { destreza: Destreza })[]; // una por destreza, en el orden de DESTREZAS
  global: CambioDestreza;                                // nivel global de antes y de ahora
  comentario: string;                                    // en español: qué ha cambiado, con ejemplos de la prueba
}
```

`tipo` es `inicial` si el perfil no tenía ninguna evaluación. Los niveles pasan al perfil (`Perfil.niveles`).
En una reevaluación, el prompt recibe los niveles anteriores y el resultado (`evaluacion/v3.resultado`) añade el
comentario de qué ha cambiado, que se guarda cifrado junto con los niveles de partida; la comparación por destreza la
calcula la API (`compararEvaluaciones` del núcleo). Las iniciales y las reevaluaciones anteriores a la fase 4 llevan
`comparacion: null`. La lleva también `GET /api/perfiles/:id/evaluaciones` y el `GET` de la sesión.
`comprension_oral` queda siempre en `null`; `expresion_oral` solo se estima si el alumno contestó por voz en la
evaluación (si no, `null`, aunque el modelo diga otra cosa). Eso es lo que guarda la evaluación; el **perfil**, en
cambio, conserva en cada oral que no se midió el último nivel que tuvo (también al borrar una evaluación: los niveles
se recalculan con las que quedan, ADR 0015).

## Voz

Opcional: solo con `VOZ_URL` (perfil `voz` de compose) y el servicio `voz` respondiendo
([ADR 0013](decisiones/0013-integracion-de-la-voz.md)). La API hace de intermediaria: el audio no se guarda ni se
escribe en los registros; el texto solo se guarda si el alumno lo envía como mensaje.

| Método y ruta | Cuerpo | Respuesta |
|---|---|---|
| `GET /api/capacidades` | — | `200 { voz: boolean }` (`Capacidades`): `true` si hay `VOZ_URL` y el servicio responde a `/salud` (caché de 30 s; 5 s si no responde). Con sesión. La web enseña el micrófono y «Escuchar» solo con `voz: true`. |
| `POST /api/sesiones/:id/transcripcion` | El audio tal cual, con `Content-Type` de audio (`audio/webm`, `audio/ogg`, `audio/opus`, `audio/mp4`, `audio/m4a`, `audio/x-m4a`, `audio/wav`…, con o sin `;codecs=`) | `200 Transcripcion`, en el idioma del perfil. `palabrasDudosas`: las de confianza < 0,6, sin puntuación ni repetidas (con la confianza más baja), en orden, como mucho 30. Con silencio, `texto: ""`. Errores: `415 audio_invalido` (tipo o contenido), `400 audio_invalido` (vacío), `413 audio_demasiado_grande`, `413 audio_demasiado_largo`, `404` (sesión ajena o inexistente), `409 sesion_cerrada`, `429 voz_ocupada` / `cuota_voz_agotada`, `503 voz_ocupada`, `502`/`503 voz_no_disponible`. |
| `POST /api/sesiones/:id/mensajes/:mensajeId/audio?parte=0` | — (consulta: `parte`, desde 0, por defecto 0; `formato`: `ogg`, por defecto, o `wav`) | `200` con `audio/ogg` (Opus) o, con `formato=wav`, `audio/wav` (unas diez veces más pesado; lo pide la app en iOS, que no reproduce Ogg, [ADR 0018](decisiones/0018-voz-en-la-app.md)): la parte `parte` (desde 0) del mensaje del tutor leído con la voz del idioma. Cabeceras `X-Partes` (cuántas tiene) y `X-Recortado` (`1` si el mensaje se ha cortado en 12 partes). También en sesiones terminadas. `404` si el mensaje no es del tutor, no es de esa sesión o la sesión no es del usuario; `400 datos_invalidos` (campo `parte`) si la parte no existe (campo `formato` si no es `ogg` ni `wav`); `409 sin_texto_para_leer`; límites y errores del servicio como arriba. |

Cómo se prepara el texto que se lee (`web/src/lib/lectura.ts`, núcleo): sin marcas de Markdown ni énfasis, sin los
plegables (las soluciones de los ejercicios), con punto tras títulos y elementos de lista, y troceado por frases en
partes de como mucho 800 caracteres. Todo se lee con la voz del idioma del perfil, también lo que esté en español.

Mensajes por voz: la web manda `origen: "voz"` y las `palabrasDudosas` de la transcripción. La API se queda solo con
las que siguen en el `contenido` enviado (el alumno puede haberlo corregido) y las guarda cifradas con el mensaje. El
análisis y la evaluación las reciben como datos (ver `api/src/ia/prompts/LEEME.md`).

**Límites de voz**, aparte de los de la IA: como mucho 2 peticiones de voz a la vez por usuario (`429 voz_ocupada`) y
`VOZ_PETICIONES_DIARIAS` al día UTC (por defecto 600; `429 cuota_voz_agotada` con `Retry-After`). Cada transcripción y
cada parte leída cuentan una. El audio no puede pasar de `VOZ_MAX_MB_AUDIO` (10 MB por defecto), y la web graba como
mucho 60 s. La app (`movil/`) usa los mismos endpoints con `Authorization: Bearer`: graba M4A (AAC, mono, 64 kbit/s,
`Content-Type: audio/mp4`; unos 480 KB por minuto), también como mucho 60 s, y pide la lectura en Ogg en Android y en
WAV en iOS ([ADR 0018](decisiones/0018-voz-en-la-app.md)). La web no tiene `proxy.ts`, así que no se aplica `proxyClientMaxBodySize` de Next.js: el rewrite de
`/api/*` reenvía el cuerpo entero.

## Vocabulario

Las tarjetas salen del análisis de las conversaciones (`expresionesNuevas`) y se planifican con FSRS-6 del núcleo
(`web/src/lib/fsrs.ts`, ADR 0006 y 0009). Las listas de un perfil están en `/api/perfiles/:id/tarjetas…`.

| Método y ruta | Cuerpo | Respuesta |
|---|---|---|
| `POST /api/tarjetas/:id/repaso` | `{ nota: 1 | 2 | 3 | 4, venceVisto?: string }` | `200 { tarjeta: TarjetaVocabulario, proximoRepaso: string, intervaloDias: number }`. Aplica `repasar` del núcleo con la hora de la API, en una transacción (la tarjeta se bloquea con `FOR UPDATE`), guarda el estado nuevo y apunta el repaso en `repasos_tarjeta` (nota, estabilidad y dificultad de antes y días transcurridos). `proximoRepaso` es el nuevo `vence`; `intervaloDias`, fraccionario en los pasos de aprendizaje (10 min = 0,00694…). Se puede repasar una tarjeta que aún no vence (repaso anticipado). `400 datos_invalidos` si la nota no es 1–4. `venceVisto` es el `vence` de la tarjeta cuando se enseñó: si ya no coincide, ese repaso ya se guardó (un reintento tras un fallo de red, otra pestaña) y la respuesta es `409 tarjeta_ya_repasada` sin repasar otra vez. |
| `DELETE /api/tarjetas/:id` | — | `204` (borra la tarjeta y sus repasos). Si la expresión vuelve a salir en un análisis, se crea como nueva. |

Notas: 1 = otra vez, 2 = difícil, 3 = bien, 4 = fácil. Una tarjeta de otro usuario es `404 no_encontrado`. La web
calcula con el mismo `repasar` el intervalo que daría cada nota para enseñarlo en los botones; el que vale es el
de la respuesta.

## Cuenta

La cuenta propia, con sesión ([ADR 0016](decisiones/0016-varios-usuarios.md)). Lo que pide la contraseña actual tiene
su propio límite de intentos **por cuenta**: 5 fallos → `429 demasiados_intentos` durante 15 minutos (con `Retry-After`).

| Método y ruta | Cuerpo | Respuesta |
|---|---|---|
| `PATCH /api/cuenta` | `{ nombre }` (1–100 caracteres) | `200 { usuario }` |
| `PUT /api/cuenta/contrasena` | `{ actual, nueva }` | `200 { sesionesCerradas: number }`: cambia la contraseña y **cierra todas las demás sesiones** del usuario (web y app); la de la petición sigue abierta. `400 datos_invalidos` (campo `nueva`) si no cumple la política o es igual a la actual (antes de comprobar la actual: no gasta un intento); `403 contrasena_incorrecta` (campo `actual`). |
| `GET /api/cuenta/exportacion` | — | `200` JSON descargable (`Content-Disposition: attachment; filename="ltech-mis-datos-AAAA-MM-DD.json"`), descifrado, escrito por partes. Si algo falla a mitad, la conexión se corta (el archivo queda incompleto). |
| `DELETE /api/cuenta` | `{ contrasena }` | `204` y borra la cookie: borra la cuenta y **todo** lo suyo en cascada; sus sesiones de la web y de la app dejan de valer al instante. `403 contrasena_incorrecta` (campo `contrasena`); `409 ultimo_admin` si es la única cuenta admin y quedan otras. |

Forma de la exportación (`formato: "ltech-exportacion/1"`):

```ts
{
  formato: "ltech-exportacion/1"; exportadoEn: string;
  cuenta: { id, correo, nombre, rol, creadaEn, ultimoUso };
  sesionesAbiertas: { tipo: "web" | "movil"; creadaEn; ultimoUso; caducaEn }[];   // sin tokens
  usoIA: { dia: "AAAA-MM-DD"; llamadas }[]; usoVoz: { dia; llamadas }[];
  perfiles: {
    id; idioma; modo; niveles: Niveles; unidadActual: string | null;            // clave de la unidad
    fechaUltimaEvaluacion; reevaluacionPospuestaHasta; creadoEn;
    progresoCurriculo: { unidad; nivel; estado; actualizadoEn }[];
    evaluaciones: { id; sesionId; tipo; niveles; nivelesAnteriores; justificacion; comentarioCambios; modelo; versionPrompt; creadaEn }[];
    errores: { id; categoria; clavePatron; dicho; correccion; explicacion; vecesVisto; sesionesSinAparecer;
               primeraVez; ultimaVez; estado; superadoEn; apariciones: { sesionId; dicho; correccion; explicacion; gravedad; creadaEn }[] }[];
    tarjetas: { id; expresion; traduccion; ejemplo; sesionOrigenId; estado; estabilidad; dificultad; vence; ultimoRepaso;
                repeticiones; lapsos; creadaEn; repasos: { nota; repasadaEn; estabilidadAntes; dificultadAntes; diasTranscurridos }[] }[];
    sesiones: { id; tipo; estado; iniciadaEn; finalizadaEn; duracionSegundos; unidad; resumen; tareaManana;
                instruccionesDelTutor;                                            // el system prompt de la sesión
                modelo; versionPrompt; versionPromptLeccion;
                mensajes: { orden; rol; contenido; origen; palabrasDudosas; creadoEn }[];
                analisis: { datos; modelo; versionPrompt; creadoEn } | null }[];
  }[];
}
```

## Administración

Solo cuentas `admin` ([ADR 0016](decisiones/0016-varios-usuarios.md)): cualquier otra recibe `403 solo_admin` (sin
sesión, `401`). Ningún endpoint de aquí lee el contenido de nadie (perfiles, sesiones, mensajes, errores, tarjetas).

| Método y ruta | Cuerpo | Respuesta |
|---|---|---|
| `GET /api/admin/invitaciones` | — | `200 { invitaciones: Invitacion[] }` (las 200 más recientes primero; sin tokens) |
| `POST /api/admin/invitaciones` | `{ correo?: string \| null, dias?: number }` (`dias` de 1 a 30, por defecto 7) | `201 { invitacion: Invitacion, token }`. El **token solo va en esta respuesta** (se guarda su SHA-256); el enlace es `<origen de la web>/registro?invitacion=<token>`. `409 correo_en_uso` si ya hay una cuenta con ese correo. |
| `DELETE /api/admin/invitaciones/:id` | — | `204`: la anula (si ya estaba anulada o caducada, igual). `409 invitacion_usada`; `404` si no existe. |
| `GET /api/admin/usuarios` | — | `200 { usuarios: CuentaAdmin[] }`, por orden de alta: nombre, correo, rol, alta y último uso (se apunta al entrar y con el uso de la sesión, como mucho cada minuto). |

Desde la consola, sin la web: `node scripts/crear-invitacion.mjs [--correo …] [--dias …] [--url …]` (dentro del
contenedor `api`: `node dist/crear-invitacion.js`).
