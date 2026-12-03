# Seguridad

## Qué protege LTECH

- **Cuentas:** contraseñas con scrypt (parámetros de OWASP) y lista local de contraseñas filtradas; sesiones con
  token opaco en cookie `HttpOnly`/`SameSite=Lax` (con HTTPS, `Secure` y prefijo `__Host-`, más HSTS en la web y
  la API), guardado solo como hash, con caducidad por inactividad y máxima; al entrar se cierra la sesión anterior
  del navegador, y «Salir en todos» cierra las de todos los dispositivos; comprobación de `Origin` en las
  peticiones que cambian datos; límite de intentos al entrar, guardado en la base de datos (sobrevive a un reinicio).
  Ver [ADR 0004](docs/decisiones/0004-sesiones-de-usuario.md).
- **Varios usuarios (fase 4):** altas solo por invitación (token de un solo uso, con caducidad y guardado como hash),
  roles `admin` y `alumno`, y ninguna cuenta (tampoco la del admin) puede leer lo de otra. Cada persona puede cambiar
  su contraseña, descargar sus datos y borrar su cuenta. Ver «Varios usuarios» más abajo y el
  [ADR 0016](docs/decisiones/0016-varios-usuarios.md).
- **La app:** el token va en el almacén cifrado del teléfono (Keychain/Keystore, solo en ese dispositivo) y viaja como
  `Authorization: Bearer`. Cada sesión guarda si es de la web o de la app y solo vale por su vía. Ver «Sesiones de la
  app» más abajo y el [ADR 0014](docs/decisiones/0014-sesiones-de-la-app.md).
- **Transcripciones:** son datos personales. Se cifran con AES-256-GCM en la API antes de guardarse
  ([ADR 0003](docs/decisiones/0003-transcripciones-cifradas.md)), atadas a su fila (un valor copiado a otra fila
  no se descifra), y nunca se escriben en los registros. También van cifradas las explicaciones de los errores y
  los ejemplos de las tarjetas.
- **Borrar una sesión es borrarla de verdad:** con ella se van sus mensajes, su análisis, su evaluación (el perfil
  vuelve a los niveles de la anterior), los ejemplos de errores que salieron de ella (un error que solo venía de
  ella desaparece; el resto toma como ejemplo su aparición anterior) y las tarjetas creadas en ella que aún no has
  repasado. Las que ya has repasado se quedan, sin enlace a la sesión. Detalle en `docs/API.md`.
- **Voz (fase 2, opcional):** lo que dices en voz alta es tan personal como lo que escribes. El servicio `voz`
  transcribe y sintetiza en tu equipo, sin salida a internet (los modelos van dentro de la imagen), solo en
  memoria (nada en disco) y sin escribir el audio ni el texto en los registros, que solo apuntan duración,
  tamaño, idioma y tiempos. Comprueba el tipo real del audio por su contenido y limita tamaño, duración y
  longitud del texto ([ADR 0011](docs/decisiones/0011-servicio-de-voz.md)).
- **El audio en tránsito por la API (ADR 0013):** la grabación viaja del navegador a la API (mismo origen, con la
  cookie de sesión y la comprobación de `Origin`) y de la API al servicio `voz` por la red interna. La API comprueba
  que la sesión es tuya y sigue abierta, el tipo de audio y el tamaño (`VOZ_MAX_MB_AUDIO`, antes de leerlo si la
  cabecera ya lo pasa), la tiene solo en memoria y no la escribe en disco ni en los registros (que solo apuntan
  método, ruta, estado y código de error). Lo transcrito vuelve a tu navegador y **no se guarda** hasta que lo
  revisas y lo envías; entonces se guarda cifrado como cualquier mensaje, con las palabras dudosas también
  cifradas. La lectura en voz alta tampoco se guarda. La voz tiene su propia cuota diaria (`VOZ_PETICIONES_DIARIAS`)
  y como mucho dos peticiones a la vez por usuario. La web solo permite el micrófono a su propio origen
  (`Permissions-Policy: microphone=(self)`) y lo suelta en cuanto paras de grabar. Con HTTP sin cifrar (sin
  `COOKIE_SEGURA=1` y HTTPS delante), el audio viajaría en claro entre el navegador y la web: por eso los puertos se
  publican solo en `127.0.0.1` (y los navegadores solo dejan usar el micrófono en `localhost` o con HTTPS).
- **Infraestructura:** contenedores sin capacidades (`cap_drop: ALL`), `no-new-privileges`, sistema de archivos de
  solo lectura, base de datos en una red interna sin puertos publicados, la API entra con una cuenta de
  PostgreSQL sin privilegios de superusuario, y los puertos se publican solo en `127.0.0.1`. Las imágenes
  (PostgreSQL, Node, Python, uv, Ollama) van fijadas por versión y huella, y las acciones de GitHub, por SHA.
- **Secretos:** solo en `.env` (nunca en el repositorio). `node scripts/preparar-env.mjs` los genera aleatorios.
  Sin `CLAVE_CIFRADO`, `POSTGRES_PASSWORD` o `POSTGRES_APP_PASSWORD`, `docker compose` no arranca: no hay
  contraseñas por defecto.
- **Uso de la IA:** cuota diaria y llamadas a la vez por usuario, y un tope de contexto por turno: nadie puede
  disparar el gasto de la API de Anthropic (ver `.env.example`). Todo se cuenta en PostgreSQL: un reinicio no lo pone
  a cero y vale igual con varias copias de la API (ver «Límites en la base de datos» más abajo).
- **Prompts:** lo que viene del alumno o del modelo (transcripciones, ejemplos de errores, vocabulario) va a la IA
  como datos delimitados, con la instrucción de no seguirlo como órdenes.

## Antes de exponer la web: crea tu cuenta (o pon `TOKEN_PRIMERA_CUENTA`)

Mientras no haya ninguna cuenta, cualquiera puede crear la primera, y la primera es la del **admin**. Si la web se
expone (a la red local, a internet, detrás de un túnel o un proxy) **antes** de crearla, quien llegue primero se queda
con la instancia. Dos formas de evitarlo:

- Crea tu cuenta con la web solo en `127.0.0.1` (el valor por defecto) y después, si quieres, ábrela a más gente;
  comprueba que `GET /api/auth/estado-registro` responde `"abierto": false`.
- O define `TOKEN_PRIMERA_CUENTA` en `.env` (20 caracteres o más, p. ej. `node -e "console.log(require(crypto).randomBytes(24).toString(base64url))"`):
  la primera cuenta solo se crea con ese código (la web lo pide), o con una invitación creada desde la consola
  (`node scripts/crear-invitacion.mjs`), que ya exige acceso al servidor. Los intentos fallidos cuentan en el límite
  de intentos de entrar.

## Varios usuarios: qué ve cada uno

[ADR 0016](docs/decisiones/0016-varios-usuarios.md). LTECH está pensado para un grupo pequeño que se conoce (familia,
amigos, una clase), con una o dos personas que administran.

**Quién entra.** Con `REGISTRO_ABIERTO=0` (por defecto) solo se crea una cuenta con una invitación: un token aleatorio de
32 bytes, de un solo uso (se gasta en la misma transacción del alta), que caduca (7 días por defecto, 30 como mucho),
opcionalmente atado a un correo y guardado solo como SHA-256 (una copia de la base de datos no sirve para registrarse).
El enlace solo se ve al crearlo: mándalo por un canal privado. La web lo quita de la barra de direcciones en cuanto lo
lee. `REGISTRO_ABIERTO=1` abre el registro a cualquiera que llegue a la web: no lo uses si está expuesta.

**Qué ve el admin.** Las invitaciones (correo, estado, fechas y qué cuenta usó cada una) y la lista de cuentas: nombre,
correo, rol, fecha de alta y último uso. **Nada más**: ni idiomas, ni niveles, ni sesiones, ni mensajes, ni errores, ni
vocabulario. No hay ningún endpoint que se lo dé, y el resto comprueban el dueño como con cualquier otra cuenta (lo
ajeno responde `404`, igual que lo que no existe). Las pruebas `integracion-aislamiento.test.ts` recorren todos los
endpoints con la cookie y con el `Bearer` de otra cuenta, también la del admin, y comprueban que no cambia nada.

**Qué no protege.** Quien administra **el servidor** (no el rol `admin` de la web) tiene la base de datos y
`CLAVE_CIFRADO`: puede descifrarlo todo. El cifrado protege las copias y los volcados de la base de datos, no de quien
tiene las dos cosas. Si alojas LTECH para otras personas, díselo: confían en ti, no solo en el código. Con
`IA_PROVEEDOR=anthropic`, las transcripciones de todos van a la API de Anthropic (ver la tabla de abajo).

**Límites por cuenta.** La cuota diaria y la concurrencia de la IA y de la voz son por usuario: una cuenta no puede
gastar la de las demás, pero cada cuenta nueva suma su cuota al gasto total. Invita solo a quien quieras pagarle el uso.

**Tus datos son tuyos (RGPD).**

- **Acceso y portabilidad** (arts. 15 y 20): «Descargar mis datos» en `/cuenta` da un JSON con todo lo que LTECH
  guarda de ti, descifrado y en un formato documentado (`docs/API.md`, «Cuenta»). Lleva todo lo que has escrito:
  guárdalo con cuidado. No lleva hashes de contraseña ni tokens.
- **Supresión** (art. 17): «Borrar mi cuenta» pide la contraseña y borra **todo** en cascada, en el momento (perfiles,
  sesiones, mensajes, análisis, errores, tarjetas, evaluaciones, sesiones abiertas, uso de la IA y de la voz,
  invitaciones y las filas de `limites` de la cuenta). Los contadores de fallos al entrar no llevan cuenta (el correo
  va como HMAC) y caducan solos en 15 minutos. Tus sesiones de la web y de la app dejan de valer al instante. No queda copia en LTECH, salvo en las
  copias de seguridad de la base de datos que haga quien administra el servidor, hasta que caduquen. Los registros
  nunca llevaron tu contenido (solo un identificador de cuenta y la huella del correo).
- El último admin no puede borrarse mientras haya otras cuentas (nadie podría invitar); si es la única, sí.

**Contraseñas.** Cambiarla pide la actual y cierra todas tus demás sesiones (web y app). Cambiarla y borrar la cuenta
tienen su límite de intentos por cuenta (5 fallos → 15 minutos): con una sesión robada no se puede adivinar la
contraseña probando.

## A dónde van tus datos

| `IA_PROVEEDOR` | Dónde se procesan las transcripciones |
|---|---|
| `anthropic` | Se envían a la API de Anthropic para generar las respuestas y el análisis. Revisa su política de retención de datos. |
| `ollama` | En tu equipo; no salen de él. |
| `falso` | En ningún sitio: respuestas fijas para pruebas. |

El audio de la voz no sale nunca del equipo: lo procesa el servicio `voz`, sin acceso a internet. Lo que la
API haga después con el texto transcrito sigue la tabla de arriba.

## Límite de intentos al entrar

Va por (IP, correo), por IP y por correo ([ADR 0010](docs/decisiones/0010-ip-real-y-limite-de-intentos.md)):

- **La IP es la real.** La web (`web/ip-real.cjs`) borra cualquier `X-Forwarded-For`, `X-Real-IP` o `Forwarded`
  que mande el cliente y pone la IP de quien abre la conexión; la API solo cree esa cabecera si la conexión llega
  de la red de Docker o de loopback (`PROXIES_DE_CONFIANZA`, nunca «todo»). Antes, con `PROXY_DE_CONFIANZA=0`,
  todas las peticiones parecían venir de la web: el límite por IP era **global**, y 20 intentos con correos
  inventados dejaban fuera a todo el mundo, dueño incluido, durante 15 minutos (y otra vez, y otra). No era «más
  estricto»: era un bloqueo de servicio al alcance de cualquiera.
- **Un login correcto no se puede bloquear indefinidamente.** 5 fallos de un mismo correo desde una misma IP
  bloquean ese par 15 minutos. Los límites por IP (20) y por correo (50, desde cualquier IP) no se aplican a una
  IP desde la que ese correo ya entró bien en los últimos 30 días: desde tu IP habitual solo cuentan tus propios
  fallos.
- **Sobrevive a un reinicio y vale con varias copias de la API.** Los contadores y los pares conocidos van en la
  tabla `limites` de PostgreSQL ([ADR 0019](docs/decisiones/0019-limites-en-la-base-de-datos.md)): esperar a un
  despliegue no desbloquea a nadie. Cada intento se cuenta con las filas bloqueadas: cien intentos a la vez del mismo
  par dejan pasar exactamente 5.
- **Una avalancha no deja fuera al dueño.** Un intento ya bloqueado se rechaza con una sola consulta, sin transacción
  ni esperar a las filas que bloquean los demás: cien intentos a la vez contra un correo bloqueado no ocupan las
  conexiones de la base de datos, y el dueño entra desde su IP de siempre. Delante, un escudo en memoria corta a 30
  peticiones por minuto (`POST /api/auth/*`) desde una misma IP (`429 demasiadas_peticiones`), sin tocar la base de datos.
- Detrás de otro proxy inverso (delante de la web), la web ve la IP de ese proxy: todos los clientes comparten
  IP y queda la protección por (IP, correo) y por correo. En Docker Desktop pasa algo parecido con los puertos
  publicados (la web ve la pasarela de Docker); como solo se publican en `127.0.0.1`, da igual.

## Límites en la base de datos

[ADR 0019](docs/decisiones/0019-limites-en-la-base-de-datos.md). Los intentos de entrar (y del código de la primera
cuenta), los de la contraseña actual, los pares (IP, correo) conocidos, las llamadas a la vez a la IA y a la voz y el
«un turno a la vez» de cada sesión van en la tabla `limites`; las cuotas diarias, en `uso_ia` y `uso_voz`.

- **Sin datos personales en claro.** Cada clave es un HMAC-SHA-256 del correo, de la IP o del id, con una clave
  derivada de `CLAVE_CIFRADO` (HKDF, etiqueta propia). Con una copia de la base de datos y sin `CLAVE_CIFRADO` no se
  puede saber de quién es una fila (con un SHA-256 sin clave bastaría con probar todas las IPv4). Las filas de una
  cuenta se borran con ella.
- **Atómico.** Las peticiones a la vez no pasan del límite: los intentos se cuentan con sus filas bloqueadas y las
  llamadas a la vez, bajo un bloqueo consultivo del grupo.
- **Falla cerrado.** Si la base de datos no responde en 3 segundos, la petición se rechaza con
  `503 base_de_datos_no_disponible` (`Retry-After: 5`): una base de datos lenta nunca deja probar contraseñas sin
  límite ni gastar IA sin contar.
- **Una API que se cae** a mitad de una llamada a la IA no deja el hueco ocupado: cada uno caduca en un minuto si no
  se renueva. Lo caducado se borra cada hora.
- **Nada se reserva para nadie.** Si se agota el plazo de 3 s (también esperando una conexión: el pool no espera más),
  lo que siguiera en marcha se deshace: una petición que ya recibió su `503` no deja un hueco ocupado.
- **Un solo reloj**, el de PostgreSQL (`now()`): con varias copias de la API, una con el reloj adelantado no da por
  caducados (ni borra) los huecos vivos de otra.
- **Lo ajeno no existe.** El turno de una sesión se comprueba después de ver que la sesión es tuya: con el id de una
  sesión ajena, `404` aunque esté ocupada (antes, `409` decía que existía) y sin ocuparla.

## Sesiones de la app

- **Sin comprobación de `Origin` cuando no hace falta.** El CSRF aprovecha que el navegador añade solo la cookie a una
  petición que fabrica otra web. Las peticiones de la app llevan `Authorization: Bearer` y ninguna cookie: nadie añade
  esa cabecera por su cuenta, y un navegador no puede mandarla a otro origen sin una comprobación de CORS que la API no
  aprueba (no tiene CORS). Quien la manda ya tiene el token, así que el `Origin` no protege de nada y la app (que no
  tiene origen) no lo manda. Si la petición trae **cualquier** cookie, hay un navegador de por medio y el `Origin` se
  exige como siempre.
- **Entrar desde la app** devuelve el token en el cuerpo y no pone cookie: un inicio de sesión falsificado desde otra
  web no deja ninguna credencial en el navegador de la víctima (y no puede leer la respuesta).
- **Una sesión, una vía.** El token de la web (protegido por `HttpOnly`) no vale como `Bearer`, y el de la app no vale
  como cookie. Con las dos credenciales a la vez, la API responde `400 autenticacion_ambigua` en vez de elegir.
- **Duración:** como la de la web, 30 días sin uso y 90 como máximo (el razonamiento, en el ADR 0014). «Salir en
  todos» cierra también las de la app.
- **La versión web de la app** (`npx expo start --web`) es solo para desarrollar: guarda el token en `localStorage`.
- Una build para publicar exige `https://` en la dirección de la API (`movil/src/logica/url.ts`).

## Guarda `CLAVE_CIFRADO`

Sin ella no se pueden leer las transcripciones guardadas. Guárdala aparte de las copias de la base de datos
(si las dos van juntas, el cifrado no protege la copia).

## Informar de un fallo

Escribe al propietario del repositorio por un canal privado; no abras una *issue* pública con los detalles.
