# Arquitectura

## Mapa

```
navegador ──► web (Next.js, :3000; publicado en 127.0.0.1:3300) ──/api/* (rewrite)──► api (Express, :4000) ──► db (PostgreSQL, red interna)
                                                              │
                                                              ├──► Anthropic (Claude)  si IA_PROVEEDOR=anthropic
                                                              ├──► ollama (:11434)     si IA_PROVEEDOR=ollama
                                                              └──► voz (:8000, red interna; perfil voz)
movil (Expo) ──Authorization: Bearer──► web (/api/*) ──────────► api
```

| Carpeta | Qué es | Pruebas |
|---|---|---|
| `api/` | Express 5 + `pg`, TypeScript ESM (resolución `bundler`: la ejecuta tsx y la empaqueta esbuild). Migraciones, autenticación, IA, sesiones, análisis. | `tsx --test` |
| `web/` | Next.js 16 + React 19 + Tailwind 4 + TanStack Query. | Vitest |
| `web/src/lib/` | **Núcleo**: tipos, MCER, FSRS, currículo. Sin DOM, Node ni red (`tsconfig.nucleo.json`). | Vitest |
| `movil/` | Expo SDK 58 + Expo Router. Importa el núcleo como `@nucleo/…` (`metro.config.js`). | Vitest (lógica pura) |
| `voz/` | Python 3.12 + uv, faster-whisper y Piper (fase 2). Solo lo llama la API. | pytest |
| `e2e/` | Pruebas en el navegador con Playwright y axe: el recorrido de una persona por la web, 375 px sin desbordes y accesibilidad. También las capturas del README (`e2e/capturas/`, con su `capturas.config.ts`). | Playwright (`node scripts/e2e.mjs`) |
| `scripts/` | `ci.mjs` (lint, tipos y pruebas de todo, también `voz/` con uv), `preparar-env.mjs` (`.env` con secretos aleatorios), `prueba-humo.mjs` (de principio a fin contra un stack desechable), `e2e.mjs` (levanta el stack desechable `ltech-e2e`, corre `e2e/` y lo borra), `capturas.mjs` (el mismo stack en `ltech-capturas`, con datos de demostración, hace las capturas de `docs/capturas/`; ambos usan `stack-desechable.mjs`), `crear-invitacion.mjs` (invitación desde la consola, ADR 0016), `probar-ia.mjs` (una llamada de prueba al proveedor de IA real, ADR 0020) y `db/permisos.sql` (la cuenta `ltech_app`). | — |

## El núcleo compartido

`web/src/lib/` contiene lógica pura que usan la web, la API y la app:

| Archivo | Contenido |
|---|---|
| `tipos.ts` | Tipos del contrato (`docs/API.md`) y constantes con los valores de cada enumerado |
| `mcer.ts` | Niveles MCER: orden, comparación, nivel global (mediana de las destrezas evaluadas, hacia abajo), cuánto explicar en español según el nivel |
| `fsrs.ts` | Algoritmo FSRS-6 (repaso espaciado de las tarjetas; planificación en [ADR 0009](decisiones/0009-planificacion-fsrs.md)) |
| `curriculo.ts` | Qué unidad del currículo toca según el progreso y qué sesión toca hoy (`recomendarSesion`, [ADR 0012](decisiones/0012-leccion-del-dia.md)) |
| `reevaluacion.ts` | Cuándo toca la reevaluación periódica, posponerla y comparar dos evaluaciones por destreza ([ADR 0015](decisiones/0015-reevaluacion-mensual.md)) |
| `progreso.ts` | Tipos del panel de progreso (`Progreso`, `Racha`, `PerfilConRacha`) y sus constantes (90 días, zona por defecto, nota de acierto) |
| `markdown.ts` | Subconjunto seguro de Markdown de los mensajes del tutor (encabezados, listas, plegables), en bloques; el énfasis lo hace `enfasis.ts` |

En el navegador, `web/src/cliente/` tiene el cliente HTTP (`api.ts`, errores tipados `ErrorApi`) y el lector del
streaming del tutor (`sse.ts`).

Reglas: sin dependencias de npm, sin DOM, sin Node, sin red. `npm run nucleo` en `web/` lo comprueba.

- La web lo importa con `@/lib/…`.
- La API lo importa con `@nucleo/…`: `tsx` lo resuelve con los `paths` de `api/tsconfig.json` y la build de
  producción lo empaqueta con esbuild. Por eso la imagen de la API se construye con la raíz del repositorio como
  contexto ([ADR 0002](decisiones/0002-nucleo-compartido-con-la-api.md)). `npm run tipos` en `api/` genera las
  declaraciones del núcleo con su propio tsconfig y comprueba la API contra ellas.
- La app lo importa con `@nucleo/…`: `metro.config.js` resuelve el alias a `../web/src/lib`, y el `tsconfig` y Vitest
  tienen el mismo.

## Una sesión con el tutor

En la API, `src/rutas/` valida y responde, `src/servicios/` hace las consultas y orquesta la IA (nunca dentro de
una transacción), y `src/dominio/` tiene la lógica pura.

1. **Antes** (`POST /api/sesiones`): la API arma el contexto con el nivel, los 5 errores activos más vistos,
   las tarjetas que vencen hoy y la unidad del currículo actual (`api/src/dominio/contexto.ts`), y lo pasa al
   prompt versionado del tutor. Ese *system prompt* se guarda cifrado en la sesión (`sesiones.prompt_sistema`) y
   se reutiliza en cada turno: no cambia durante la sesión y la caché de prompts lo aprovecha. El tutor saluda.
2. **Durante** (`POST /api/sesiones/:id/mensajes`): turnos en streaming (SSE). El mensaje del usuario se guarda
   antes de llamar a la IA; si el navegador se desconecta, se cancela la llamada. Un turno a la vez por sesión.
   El tutor no corta la fluidez por fallos menores, pero corrige al momento los repetidos y los que cambian el
   sentido.
3. **Después** (`POST /api/sesiones/:id/finalizar`): una segunda llamada analiza la transcripción y devuelve JSON
   validado con un esquema (zod). En una transacción, `registrarErrores` (función pura, `dominio/errores.ts`)
   decide qué errores suben el contador, cuáles son nuevos y cuáles pasan a `superado`
   ([ADR 0005](decisiones/0005-regla-de-error-superado.md)); cada aparición va a `apariciones_error` y las
   expresiones nuevas a `tarjetas_vocabulario` (estado inicial de FSRS, `tarjetaNueva`). Si la IA falla, la
   sesión queda `fallida` y se puede reintentar.
4. **Evaluación**: al crear el perfil se abre una sesión `evaluacion`; al finalizarla, otra llamada estructurada
   devuelve el nivel por destreza, se guarda en `evaluaciones` y pasa a los niveles del perfil. Las siguientes son
   reevaluaciones (ver abajo).

## La reevaluación mensual

[ADR 0015](decisiones/0015-reevaluacion-mensual.md). Sin trabajos programados: todo se decide al responder.

1. **¿Toca?** `aPerfil` (`servicios/perfiles.ts`) aplica `reevaluacionPendiente` del núcleo con la fecha de la
   última evaluación, el aplazamiento (`perfiles_idioma.reevaluacion_pospuesta_hasta`) y `REEVALUACION_DIAS`. Si
   toca, `recomendarSesion` devuelve `evaluacion`. «Recordármelo en una semana» (`POST …/reevaluacion/posponer`)
   guarda el aplazamiento con el perfil bloqueado.
2. **La prueba**: una sesión `evaluacion` como la inicial; `evaluacion/v2` recibe los niveles anteriores y sabe que es
   una reevaluación (empieza por el nivel anterior y busca el siguiente).
3. **El resultado**: en una reevaluación, `evaluacion/v3.resultado` se pide con un esquema que añade
   `comentarioCambios`. En la transacción se guardan los niveles nuevos, los de partida (`niveles_anteriores`, en claro)
   y el comentario (cifrado), y se borra el aplazamiento. La comparación por destreza (sube, igual, baja) la calcula la
   API al responder con `compararEvaluaciones` del núcleo.
4. **Borrar** la sesión: como cualquier evaluación, el perfil vuelve a la anterior (niveles y fecha).

En la web, `BotonSesionDeHoy` cambia el botón por un aviso («Ha pasado un mes: ¿vemos cuánto has avanzado?», con
«Empezar», «Recordármelo en una semana» y la sesión de siempre); el perfil ofrece «Reevaluarme ahora»; el resumen y
la lista de evaluaciones enseñan antes → ahora con flecha y palabra (`resumen/ComparacionEvaluacion.tsx`); y el gráfico
de niveles marca las reevaluaciones con un rombo hueco. La app hace lo mismo en el inicio y el resumen
(`logica/inicio.ts`: `tocaReevaluacion`, `filasComparacion`).

## La lección del día

En los idiomas `desde_cero`, «la sesión de hoy» es una **lección** de la unidad actual mientras no esté completada;
en `perfeccionamiento`, una conversación sobre la unidad (el registro) elegida. La API lo dice en
`Perfil.sesionRecomendada` y la web lo usa en el botón «Sesión de hoy», que ofrece también el otro tipo
([ADR 0012](decisiones/0012-leccion-del-dia.md)).

1. **Abrir** (`POST /api/sesiones { tipo: "leccion" }`): con el mismo contexto que el tutor, una llamada estructurada
   (`leccion/vN`) genera la lección (objetivo, explicación, ejemplos, ejercicios con soluciones, diálogo, conexión
   con sus errores). `dominio/leccion.ts` la convierte en el subconjunto de Markdown que pinta la web y se guarda
   cifrada como primer mensaje del tutor. El *system prompt* de la práctica (`leccion-practica/vN`) se guarda como
   el del tutor; la sesión guarda su unidad y la versión de los dos prompts.
2. **Practicar**: turnos SSE como en una conversación. Como el primer mensaje del tutor siempre va en el contexto
   (`recortarHistorial`), el tutor tiene la lección delante en cada turno.
3. **Finalizar**: `analisis-leccion/vN` devuelve el análisis de siempre más `objetivosCumplidos` y `porQue`. En la
   misma transacción que los errores y las tarjetas, con el perfil bloqueado, `aplicarLeccion`
   (`servicios/perfiles.ts`) marca la unidad como `completada` y pasa a la siguiente (`unidadTrasCompletar` del
   núcleo). El veredicto se guarda cifrado con el análisis.

En la web, `TextoRico` pinta los mensajes del tutor con `lib/markdown.ts` (bloques) y `Enfasis` (negrita y cursiva):
siempre elementos de React, nunca HTML. `/perfiles/[id]/curriculo` enseña las unidades por nivel con su estado y
deja elegir otra.

## Repaso de vocabulario

Las expresiones nuevas del análisis se guardan como tarjetas (`tarjetas_vocabulario`) con el estado inicial de FSRS.
Una tarjeta está **pendiente** cuando `vence <= ahora`; ese criterio es el mismo en la lista de pendientes y en el
contador del perfil (`api/src/servicios/tarjetas.ts`).

1. La web pide una tanda (`GET /api/perfiles/:id/tarjetas/pendientes`, 20 por defecto) y la copia al empezar: el
   repaso en curso no cambia aunque la consulta se vuelva a pedir.
2. Al ver la respuesta, la web calcula con `repasar` del núcleo el intervalo de cada nota, solo para enseñarlo.
3. Cada nota va a `POST /api/tarjetas/:id/repaso`. La API bloquea la tarjeta (`FOR UPDATE`), aplica `repasar`
   con su propia hora (`api/src/dominio/tarjetas.ts`), guarda el estado y apunta el repaso en `repasos_tarjeta`
   para poder ajustar los parámetros más adelante (ADR 0006). La web manda también el `vence` que vio: si ya no
   coincide, el repaso ya se había guardado (`409 tarjeta_ya_repasada`) y un reintento tras un fallo de red no
   cuenta dos veces.
4. La lógica de la pantalla (fases, atajos 1–4 y espacio, qué hacer con cada error) es un reducer puro en
   `web/src/cliente/repaso.ts`.

## Panel de progreso

`GET /api/perfiles/:id/progreso?zona=&desde=` (`api/src/servicios/progreso.ts`) devuelve en una respuesta la racha,
la actividad de 90 días, la evolución del nivel, los errores y el vocabulario (contrato en `docs/API.md`, «Progreso»).

- **Solo SQL sobre columnas en claro.** Fechas, estados, recuentos, notas y claves de patrón: nada de lo cifrado
  (ADR 0003) hace falta para contar, así que no se descifra nada y cada cifra sale de una consulta agregada.
- **Días en la zona del usuario.** La web manda su zona IANA (`Intl…resolvedOptions().timeZone`); la API la valida
  (`dominio/zona.ts`: forma IANA y que la conozca Node; si PostgreSQL no la conoce, también `400`) y agrupa con
  `iniciada_en AT TIME ZONE zona`. Sin zona, `Europe/Dublin`. Así una sesión a las 00:30 cuenta en el día local
  correcto, que en UTC puede ser el anterior.
- **Racha** (también en la lista de perfiles y en el detalle): «islas» de días con sesión analizada (`día − número
  de fila` es constante en una isla); la actual es la que acaba hoy o ayer.
- **Serie semanal de errores**: con el estado de hoy de cada error (`primera_vez`, `estado`, `superado_en`) se
  cuenta cuántos estaban activos y superados al final de cada semana. No hay historial de cambios de estado, así que
  un error que volvió tras superarse cuenta como activo desde el principio: es una aproximación, documentada.

En la web, `/perfiles/[id]/progreso` (`componentes/pantallas/PantallaProgreso.tsx`) pinta gráficos en SVG propio
(`componentes/progreso/`), sin librerías de gráficos: el mapa de actividad (rampa ordinal de un tono), el nivel en
escalón A1–C2 (un panel por destreza, mismo eje de tiempo), errores activos y superados (dos líneas, un eje),
barras ordenadas de categorías y de tarjetas por estado, y columnas de repasos por día. La lógica sin React
(semanas del calendario, escalas, marcas de los ejes, escalón, periodos y textos) está en `cliente/progreso.ts`,
con pruebas.

- **Paleta propia de los gráficos** en `globals.css` (`--serie-1`, `--serie-2`, `--calor-0…4`, `--rejilla`), con
  pasos distintos en modo oscuro, comprobada con el validador de la skill de visualización: luminosidad, croma,
  separación con daltonismo (protanopía y deuteranopía) y contraste sobre la superficie.
- **Accesibles**: cada gráfico es un grupo enfocable; las flechas recorren los puntos y enseñan el mismo tooltip
  que el ratón, que además se anuncia (`aria-live`). Debajo, un resumen en texto o una tabla plegable con los datos.
  El texto nunca va del color de la serie: las leyendas y los tooltips llevan una marca de color al lado.
- **Periodo**: un selector (3 meses, 6 meses, 1 año, todo) manda `desde` y cambia el nivel, los errores y la tasa de
  acierto; mientras llega lo nuevo, lo anterior se queda atenuado (`keepPreviousData`).

## La app móvil

`movil/` (Expo SDK 58, Expo Router, rutas en `src/app/`) habla con la misma API a través de la web (que reenvía
`/api/*`), con la dirección de `EXPO_PUBLIC_API_URL` o la que se escriba en la pantalla «Servidor».

- **Sesión** ([ADR 0014](decisiones/0014-sesiones-de-la-app.md)): `POST /api/auth/entrar` con `cliente: "movil"` devuelve el
  token en el cuerpo; la app lo guarda en `expo-secure-store` (Keychain/Keystore, solo en ese dispositivo) y lo manda
  como `Authorization: Bearer`, nunca con cookies (`credentials: "omit"`). La API guarda el tipo de sesión (`web` o
  `movil`) y cada token solo vale por su vía; sin cookies, no comprueba el `Origin`. «Crear cuenta» usa
  `POST /api/auth/registro` con `cliente: "movil"` y el código de invitación ([ADR 0017](decisiones/0017-altas-desde-la-app.md)).
- **Tu cuenta** (desde el inicio y «Ajustes»): cambiar la contraseña (las demás sesiones se cierran; esta sigue),
  descargar tus datos (el JSON de `GET /api/cuenta/exportacion` se comprueba entero, se escribe en la caché con
  `expo-file-system` y se abre la hoja de compartir de `expo-sharing`; la copia se borra en la siguiente exportación y
  al salir), salir y borrar la cuenta (contraseña y escribir «BORRAR»).
- **Streaming del tutor**: `expo/fetch` da el cuerpo como `ReadableStream` y `src/logica/sse.ts` lo lee con un analizador
  SSE incremental. Si el `fetch` no da el cuerpo en streaming, se lee entero al final (misma lógica; la respuesta
  aparece de golpe).
- **Recordatorio diario**: una notificación **local** de `expo-notifications` (disparador diario a la hora elegida, por
  defecto 19:00). El permiso se pide después de explicar para qué. El texto lleva la tarea para mañana de la última
  sesión si es de ayer o de hoy; se reprograma al terminar una sesión y al abrir el inicio. Sin push: nada sale del
  teléfono.
- **Voz** ([ADR 0018](decisiones/0018-voz-en-la-app.md)), si `GET /api/capacidades` la ofrece: micrófono con
  `expo-audio` (M4A/AAC mono, máx. 60 s; el permiso se pide al pulsarlo, tras explicar para qué) que manda la
  grabación a la misma transcripción que la web y la borra del teléfono; el texto queda editable en la caja con las
  palabras dudosas enumeradas debajo y se envía con `origen: "voz"`. «Escuchar» en cada mensaje del tutor y «Leer
  respuestas en voz alta» (preferencia del teléfono): cada parte se pide en Ogg (Android) o WAV (iOS), se escribe en
  `cache/voz/`, suena y se borra.
- **Lógica sin React** en `src/logica/` (cliente HTTP con `fetch` inyectado, SSE, reducers del chat y del repaso,
  recordatorio, dirección del servidor, textos del inicio, voz), probada con Vitest. Las pantallas solo la usan.

## Varios usuarios

[ADR 0016](decisiones/0016-varios-usuarios.md). Cada fila con datos personales cuelga de `usuarios` (directamente o
por `perfiles_idioma.usuario_id`) con `ON DELETE CASCADE`, y cada consulta de un recurso filtra por el usuario de la
sesión: lo ajeno es `404`, como lo que no existe.

- **Roles** (`usuarios.rol`): `admin` o `alumno`. Viaja con la sesión (`comprobarSesion` lo lee con ella) y
  `requiereAdmin` (`api/src/auth.ts`) lo exige en `/api/admin/*` (`rutas/admin.ts`): invitaciones y lista de cuentas,
  nada de contenido.
- **Altas** (`rutas/auth.ts`): primera cuenta (admin, con `TOKEN_PRIMERA_CUENTA` si está), registro abierto o
  invitación. Todo se comprueba antes de calcular el scrypt y otra vez dentro de la transacción del alta, con el bloqueo
  consultivo de las cuentas y la invitación bloqueada (`FOR UPDATE`), que se marca usada ahí mismo.
- **Invitaciones** (`servicios/invitaciones.ts`): token de 32 bytes, solo su SHA-256 en `invitaciones`, un uso,
  caducidad y correo opcional. Las crean `/api/admin/invitaciones` y la consola (`src/cli/crear-invitacion.ts`, que
  esbuild empaqueta como `dist/crear-invitacion.js`; desde la raíz, `node scripts/crear-invitacion.mjs` lo ejecuta en
  el contenedor `api`). Se purgan con las sesiones caducadas.
- **Cuenta propia** (`rutas/cuenta.ts`): nombre, contraseña (cierra las demás sesiones), exportación y borrado. La
  exportación (`servicios/exportacion.ts`) escribe el JSON por partes, una sesión cada vez y respetando la
  contrapresión, en una transacción `REPEATABLE READ READ ONLY`. Borrar es un `DELETE FROM usuarios` en cascada (con
  la regla del último admin); las sesiones se van con él, así que los tokens dejan de valer al instante. La contraseña
  actual tiene su propio `LimitadorIntentos` por cuenta (espacio `cuenta` de la tabla `limites`).
- **`usuarios.ultimo_uso`** se apunta al entrar y junto con el uso de la sesión (como mucho cada minuto, en la misma
  sentencia).
- **Web**: `/registro?invitacion=…` comprueba la invitación (`POST /api/auth/invitacion`) y quita el token de la URL;
  `/cuenta` (`pantallas/PantallaCuenta.tsx`) y `/admin` (`pantallas/PantallaAdmin.tsx`, con el enlace para copiar).
  La cabecera enseña «Admin» solo a quien lo es; quien decide es la API.
- **Pruebas**: `integracion-cuentas.test.ts` (roles, invitaciones, primera cuenta, migración, cuenta propia) e
  `integracion-aislamiento.test.ts` (cada endpoint con la cookie y el `Bearer` de otra cuenta, también la del admin:
  `404` y nada cambia; el mismo recorrido con el dueño responde bien, para que el `404` no sea casualidad).

## Límites

[ADR 0010](decisiones/0010-ip-real-y-limite-de-intentos.md) y [ADR 0019](decisiones/0019-limites-en-la-base-de-datos.md).
Nada vive en la memoria de la API: todo va en PostgreSQL, sobrevive a un reinicio y vale con varias copias.

- **Cuotas diarias** de la IA y de la voz: `uso_ia` y `uso_voz`, un upsert que no pasa del máximo (`ia/limites.ts`).
- **Intentos** (`LimitadorIntentos`, `auth.ts`): al entrar, por par (IP, correo), IP y correo, con pares conocidos;
  en `/api/cuenta`, por cuenta. Tabla `limites`, filas bloqueadas en orden de clave dentro de una transacción corta.
- **Llamadas a la vez** (`reservarHueco`, `limites.ts`): a la IA y a la voz por usuario y un turno por sesión. Una
  fila por llamada con una concesión de 60 s que se renueva; el recuento va bajo un bloqueo consultivo del grupo.
- **Claves**: `espacio[:tipo]:HMAC-SHA-256` con una clave derivada de `CLAVE_CIFRADO`; nunca un correo ni una IP.
- **Falla cerrado**: si la base de datos no responde en 3 s, `503 base_de_datos_no_disponible`. Lo caducado se purga
  cada hora.

## IA

`api/src/ia/`: una interfaz `ProveedorIA` con dos operaciones (`conversar` en streaming y `generarEstructurado`
con esquema) y tres adaptadores: `anthropic`, `ollama` y `falso` (determinista, para pruebas y para desarrollar
sin clave). Se elige con `IA_PROVEEDOR`. Los prompts están en `api/src/ia/prompts/<uso>/vN.md` y cada sesión
guarda qué versión usó ([ADR 0001](decisiones/0001-proveedor-de-ia-intercambiable.md)).

- **Anthropic**: SDK oficial, `IA_MODELO` (por defecto `claude-opus-5-5`), esfuerzo `low` en la conversación y
  `high` en el análisis y la evaluación, salida estructurada con `output_config.format`, caché del *system prompt*
  y *fallbacks* del servidor ante un rechazo (`fallbacks: "default"`; si la cuenta no admite la beta, se repite sin
  ella). Los tokens suman todos los intentos de `usage.iterations` ([ADR 0020](decisiones/0020-verificacion-del-proveedor-real.md)).
- **Ollama**: `/api/chat` con streaming NDJSON, `format` con el JSON Schema (también en el prompt, `temperature: 0`),
  `think: false` en la conversación, `options.num_ctx` (`OLLAMA_CONTEXTO`) y `keep_alive` de 30 minutos.
- `api/src/ia/proveedores-contrato.test.ts` fija, contra un servidor HTTP local, la petición exacta de cada adaptador
  y la lectura de respuestas con la forma documentada. `node scripts/probar-ia.mjs` prueba el proveedor real
  (`src/cli/probar-ia.ts`, `dist/probar-ia.js`): una conversación y una salida estructurada.
- Toda salida estructurada se valida con zod (`ia/esquemas.ts`). Los fallos se traducen a `502 ia_no_disponible`,
  `ia_respuesta_invalida` o `ia_rechazo`; en los registros solo queda el proveedor, el motivo, el estado HTTP y, de Anthropic, el tipo, el código y el id de la petición.
- Los prompts se cargan al arrancar (si falta uno o tiene una variable mal escrita, la API no arranca). La imagen
  de producción los copia a `src/ia/prompts/`, donde los busca `dist/server.js`.

## Datos

Esquema completo en `api/src/db.ts` (array `MIGRATIONS`). Los idiomas y su currículo son datos:
`api/datos/idiomas/<codigo>.json`, cargados con un upsert al arrancar
([ADR 0007](decisiones/0007-idiomas-como-datos.md)). Añadir un idioma = añadir un JSON. Hoy, italiano, francés y
alemán tienen 10 unidades por nivel de A1 a C1, e inglés, registros de B2 y C1.

Las migraciones se aplican en orden al arrancar, cada una en una transacción, y quedan apuntadas en `migraciones`.
Una migración fusionada no se toca: los cambios van en una nueva.

| Migración | Qué hace |
|---|---|
| `001_modelo_inicial` | Usuarios, sesiones de usuario e intentos de entrar; idiomas, categorías de error y currículo; perfiles por idioma y su progreso por unidad; sesiones, mensajes, análisis y evaluaciones; errores y sus apariciones; tarjetas de vocabulario y sus repasos |
| `002_prompt_sistema_de_la_sesion` | `sesiones.prompt_sistema`: el *system prompt* de la sesión, cifrado y reutilizado en cada turno |
| `003_cifrado_v2` | Explicación cifrada de cada aparición de un error (para recuperar el ejemplo al borrar una sesión); el paso a cifrado `v2` con AAD se hace desde el código al arrancar (`recifrado.ts`) |
| `004_uso_ia` | `uso_ia`: llamadas a la IA por usuario y día, para la cuota diaria |
| `005_leccion_del_dia` | Versión del prompt de la lección en la sesión y como mucho una unidad `en_curso` por perfil ([ADR 0012](decisiones/0012-leccion-del-dia.md)) |
| `006_voz` | `mensajes_sesion.origen` y `palabras_dudosas` (cifradas), y `uso_voz` para la cuota de voz ([ADR 0013](decisiones/0013-integracion-de-la-voz.md)) |
| `007_tipo_de_sesion` | Tipo de cada sesión de usuario: `web` o `movil` ([ADR 0014](decisiones/0014-sesiones-de-la-app.md)) |
| `008_reevaluacion` | Aplazamiento de la reevaluación en el perfil, y niveles de partida y comentario de cambios (cifrado) en las evaluaciones ([ADR 0015](decisiones/0015-reevaluacion-mensual.md)) |
| `009_varios_usuarios` | Roles, último uso de la cuenta e invitaciones ([ADR 0016](decisiones/0016-varios-usuarios.md)) |
| `010_limites` | `limites`: intentos de entrar y de la contraseña actual, pares conocidos y llamadas en marcha a la IA, a la voz y por sesión, con claves HMAC ([ADR 0019](decisiones/0019-limites-en-la-base-de-datos.md)) |

Las transcripciones se cifran en la aplicación ([ADR 0003](decisiones/0003-transcripciones-cifradas.md)): los
mensajes, el *system prompt* de la sesión, el resumen y la tarea, el análisis, el `dicho`/`correccion` de los
errores y sus apariciones (con su explicación), la justificación de las evaluaciones y su comentario de cambios (en
las reevaluaciones) y el ejemplo de las tarjetas.
Cada valor va atado a su fila con AAD (`tabla:columna:id`): copiado a otra fila o columna, no se descifra.

## Voz (fase 2)

`voz/` es un servicio aparte en Python ([ADR 0011](decisiones/0011-servicio-de-voz.md)), opcional (perfil `voz`
de compose) y solo en la red `interna`: sin puerto publicado ni salida a internet. Los modelos (Whisper `small`
y una voz de Piper por idioma) van dentro de la imagen, descargados al construirla y comprobados con SHA-256.

- `POST /transcribir?idioma=…` recibe el audio en el cuerpo, comprueba por su contenido que es WebM, Ogg, WAV o
  M4A, lo decodifica en memoria y devuelve el texto con segmentos, palabras y confianzas.
- `POST /sintetizar` recibe `{ texto, idioma, voz?, formato? }` y devuelve WAV u Ogg/Opus.
- El audio y el texto no tocan el disco ni los registros. Contrato completo: `voz/README.md`.

### Integración en el chat ([ADR 0013](decisiones/0013-integracion-de-la-voz.md))

La web nunca habla con `voz`: todo pasa por la API (`api/src/voz/servicio.ts` es el cliente HTTP, `api/src/rutas/voz.ts`
las rutas y `api/src/dominio/voz.ts` la lógica pura). Sin `VOZ_URL`, la voz está desactivada.

1. **¿Hay voz?** `GET /api/capacidades` → `{ voz }`, con caché corta de `/salud`. Sin voz, el chat es el de siempre.
2. **Dictar:** la web graba con `MediaRecorder` (Opus en WebM u Ogg, o MP4; máx. 60 s) y manda el audio crudo a
   `POST /api/sesiones/:id/transcripcion`. La API comprueba sesión, `Origin`, dueño, tipo y tamaño, cuenta un uso de
   voz (`uso_voz`) y lo reenvía con el idioma del perfil. Devuelve el texto, la confianza media y las palabras
   dudosas (confianza < 0,6). No se guarda nada.
3. **Revisar y enviar:** el texto aparece editable en la caja con las dudosas marcadas (`cliente/voz.ts`,
   `Redactor`). Al enviarlo, el mensaje va con `origen: "voz"` y las dudosas que sigan en el texto; se guardan
   cifradas con el mensaje (`mensajes_sesion.origen`, `palabras_dudosas`).
4. **Analizar:** `analisis/v3`, `analisis-leccion/v2` y `evaluacion/vN.resultado` (desde `v2`) reciben las intervenciones por voz
   marcadas y las dudosas en `<pronunciacion_dudosa>`: notas prudentes de pronunciación (`Analisis.pronunciacion`) y
   `expresion_oral` solo si hubo voz.
5. **Escuchar:** `POST /api/sesiones/:id/mensajes/:mensajeId/audio?parte=N` (Ogg; con `&formato=wav`, WAV, para la
   app en iOS, ADR 0018) lee un mensaje del tutor por partes
   (`lib/lectura.ts`, núcleo: sin Markdown ni soluciones plegadas, ≤ 800 caracteres por parte). El reproductor de la
   web (`ReproductorVoz`) lee uno a la vez y pide la parte siguiente mientras suena; con «Leer respuestas en voz alta»
   (preferencia en `localStorage`), cada respuesta nueva suena al terminar el streaming.

## Decisiones (ADR)

| ADR | Decisión |
|---|---|
| [0001](decisiones/0001-proveedor-de-ia-intercambiable.md) | Proveedor de IA intercambiable (`ProveedorIA`) y prompts versionados |
| [0002](decisiones/0002-nucleo-compartido-con-la-api.md) | El núcleo de `web/src/lib` también lo usa la API (`@nucleo/…`, empaquetado con esbuild) |
| [0003](decisiones/0003-transcripciones-cifradas.md) | Transcripciones y demás datos personales cifrados en la aplicación (AES-256-GCM con AAD) |
| [0004](decisiones/0004-sesiones-de-usuario.md) | Contraseñas con scrypt y sesiones con token opaco en cookie |
| [0005](decisiones/0005-regla-de-error-superado.md) | Cuándo un error es el mismo (clave de patrón) y cuándo está superado |
| [0006](decisiones/0006-fsrs-propio.md) | FSRS implementado en el núcleo, sin dependencias |
| [0007](decisiones/0007-idiomas-como-datos.md) | Los idiomas, sus categorías de error y su currículo son datos (`api/datos/idiomas`) |
| [0008](decisiones/0008-typescript-por-carpeta.md) | Versión de TypeScript por carpeta |
| [0009](decisiones/0009-planificacion-fsrs.md) | Cómo se planifican los repasos con FSRS |
| [0010](decisiones/0010-ip-real-y-limite-de-intentos.md) | IP real del cliente y límite de intentos que no deja fuera al dueño |
| [0011](decisiones/0011-servicio-de-voz.md) | Servicio de voz en Python con la biblioteca estándar y los modelos dentro de la imagen |
| [0012](decisiones/0012-leccion-del-dia.md) | La lección del día y el avance por el currículo |
| [0013](decisiones/0013-integracion-de-la-voz.md) | Integración de la voz: la API como intermediaria, nada guardado salvo el texto enviado |
| [0014](decisiones/0014-sesiones-de-la-app.md) | Sesiones de la app: token en el cuerpo, `Bearer` y sin `Origin` |
| [0015](decisiones/0015-reevaluacion-mensual.md) | Reevaluación mensual: cuándo toca, posponerla y comparar con la anterior |
| [0016](decisiones/0016-varios-usuarios.md) | Varios usuarios: roles, altas por invitación y la cuenta propia |
| [0017](decisiones/0017-altas-desde-la-app.md) | Altas desde la app: `cliente: "movil"` también al registrarse |
| [0018](decisiones/0018-voz-en-la-app.md) | Voz en la app: M4A al grabar, WAV para iOS al escuchar y archivos temporales que se borran |
| [0019](decisiones/0019-limites-en-la-base-de-datos.md) | Los límites (intentos, pares conocidos, llamadas a la vez) en PostgreSQL, con claves HMAC y fallo cerrado |
