# 0019. Los límites, en la base de datos

- **Fecha:** 2026-12-03
- **Estado:** aceptada (PR `limites-en-bd`). Sustituye «en memoria» en el [ADR 0010](0010-ip-real-y-limite-de-intentos.md)
  y en el [ADR 0016](0016-varios-usuarios.md); las reglas y las cifras de los límites no cambian.

## Contexto

Varios límites vivían en la memoria del proceso de la API:

| Qué | Dónde | Regla |
|---|---|---|
| Intentos de entrar (y del código `TOKEN_PRIMERA_CUENTA`) | `LimitadorIntentos` (`auth.ts`) | par (IP, correo) 5, IP 20, correo 50 fallos → 15 minutos |
| Pares (IP, correo) conocidos | `LimitadorIntentos` | 30 días; un par conocido solo se bloquea por sus propios fallos |
| Contraseña actual en `/api/cuenta` | otro `LimitadorIntentos` | 5 fallos por cuenta → 15 minutos |
| Llamadas a la IA a la vez por usuario | `LimitesIA.enCurso` (`ia/limites.ts`) | `IA_CONCURRENCIA_POR_USUARIO` (2) |
| Peticiones de voz a la vez por usuario | `LimitesIA` con `RECURSO_VOZ` | 2 |
| Un turno a la vez por sesión | `SesionesOcupadas` (`rutas/sesiones.ts`) | 1 (`409 sesion_ocupada`) |

Las cuotas diarias de la IA y de la voz ya estaban en PostgreSQL (`uso_ia`, `uso_voz`). Lo demás tenía dos problemas:

1. **Se reiniciaba con la API.** Un atacante bloqueado solo tenía que esperar a un despliegue (o provocar un reinicio)
   para empezar de cero, y el dueño perdía su par conocido.
2. **No valía con varias copias de la API.** Cada copia llevaba su cuenta: con N copias, N veces los intentos y N
   veces las llamadas a la vez.

## Decisión

Todo va a una tabla compacta, `limites` (migración `010_limites`), y a `api/src/limites.ts`:

```
clave text COLLATE "C" PRIMARY KEY  -- espacio[:tipo]:HMAC-SHA-256 en hex (y /id en los huecos)
contador integer                    -- fallos (intentos) o 1 (huecos)
bloqueado boolean                   -- intentos: ha llegado al límite
caduca_en timestamptz               -- intentos: último fallo + 15 min; conocidos: + 30 días; huecos: concesión
usuario_id uuid NULL → usuarios ON DELETE CASCADE
```

- **Intentos** (`LimitadorIntentos`, espacios `entrar` y `cuenta`). `empezar()` es una transacción corta que crea las
  tres filas que falten y las bloquea con un `INSERT … ON CONFLICT (clave) DO UPDATE … RETURNING` **en orden de
  clave** (dos intentos que comparten IP o correo nunca se interbloquean), mira si el par es conocido, decide y
  cuenta el fallo. El segundo de dos intentos simultáneos espera al primero y ya ve su fallo: 30 intentos a la vez del
  mismo par dejan pasar exactamente 5. Un intento bloqueado no cuenta ni alarga el bloqueo. `acertar()` borra los
  fallos del par y del correo, devuelve el intento a la IP (si baja del límite, la desbloquea) y apunta el par como
  conocido. Las reglas son las del ADR 0010, sin cambios.
- **Huecos de concurrencia** (`reservarHueco`: IA, voz y el turno de cada sesión). Una fila por llamada en marcha,
  `grupo/id`. Recontar e insertar van juntos bajo `pg_advisory_xact_lock(hashtextextended(grupo, 0))`, así que dos
  peticiones a la vez no ven las dos el último hueco libre. Cada hueco tiene una **concesión de 60 s** que se renueva
  cada 20 s mientras dura la llamada: si la API se cae a mitad, el hueco se libera solo en un minuto (antes, con la
  memoria, se perdía con el proceso; ahora sin la renovación se quedaría ocupado para siempre). La ruta espera a
  liberar el hueco **antes** de responder: si no, la petición siguiente del mismo usuario podría encontrarlo ocupado.
- **Limpieza.** Ninguna consulta cuenta una fila caducada, así que borrarlas es solo cuestión de espacio:
  `purgarLimites` se ejecuta al arrancar y cada hora con la purga de sesiones e invitaciones (índice en `caduca_en`).
- **El reloj** es el de la base de datos (`now()`): caducidades, concesiones y purga. Ver «Revisión de seguridad».

### Claves sin datos personales: HMAC con una clave derivada de `CLAVE_CIFRADO`

La clave de cada fila es `HMAC-SHA-256(K, tipo ‖ correo ‖ IP)` en hex, con `K = HKDF(CLAVE_CIFRADO, "ltech:limites/v1")`
(la misma derivación que ya usan las huellas de los registros, con otra etiqueta). Por qué no un SHA-256 con un
*pepper*:

- Un SHA-256 sin clave no protege nada: hay 2^32 IPv4 y los correos se adivinan; quien tenga una copia de la base de
  datos lo comprobaría en segundos. Hace falta un secreto que **no** esté en la base de datos.
- Ese secreto ya existe y ya se guarda aparte de las copias (`SECURITY.md`): `CLAVE_CIFRADO`. Un *pepper* nuevo sería
  otra variable de entorno que generar, documentar y guardar, para obtener lo mismo.
- HMAC es la construcción estándar de un hash con clave (un `sha256(pepper ‖ dato)` casero funciona, pero HMAC no
  depende de detalles como la extensión de longitud). La etiqueta propia separa esta clave de la de cifrado y de la
  de los registros: una huella del registro no se puede cruzar con una fila de `limites`.
- El `tipo` entra en el HMAC: la misma IP da huellas distintas como «IP» y dentro de un par.

Si `CLAVE_CIFRADO` cambia, las filas existentes dejan de coincidir: los contadores empiezan de cero y los pares
conocidos se olvidan (como antes con un reinicio). Es aceptable: rotar la clave es raro y se hace a mano.

### Si la base de datos va lenta o no responde: falla cerrado

Cada comprobación tiene un plazo (`MS_PLAZO_LIMITES`, 3 s): en el cliente (`Promise.race`, que cubre también esperar
una conexión del pool) y en el servidor (`SET LOCAL statement_timeout` y `lock_timeout`, para que PostgreSQL suelte
los bloqueos). Si se agota o la consulta falla, la petición se rechaza con
`503 base_de_datos_no_disponible` y `Retry-After: 5`: **nunca se deja pasar un intento sin contarlo**.

- **Al entrar**, la otra opción (dejar pasar si la base de datos no contesta) convertiría «hacer lenta la base de
  datos» en «probar contraseñas sin límite». Y entrar necesita la base de datos de todas formas (el usuario, la
  sesión): sin ella no se puede entrar, así que fallar cerrado no le quita nada al dueño.
- **En la IA y la voz**, igual: la cuota diaria ya estaba en la base de datos y ya fallaba cerrada; dejar pasar sin
  contar los huecos permitiría disparar el gasto justo cuando algo va mal.
- Lo que siga en marcha tras el plazo no deja nada hecho: la transacción se deshace (y un hueco confirmado justo al
  vencer el plazo se borra). Ver «Revisión de seguridad».
- Liberar un hueco nunca falla hacia el usuario: si no se puede borrar, caduca solo.

## Alternativas descartadas

- **Redis u otro almacén**: otro servicio que desplegar, asegurar y respaldar para un volumen mínimo. PostgreSQL ya
  está y las operaciones son pocas y cortas (entrar: una transacción corta y unas pocas consultas).
- **Una sola sentencia con CTE para `empezar()`**: con `READ COMMITTED`, la comprobación vería una foto anterior a
  los fallos concurrentes y varios intentos pasarían a la vez; o habría que contar antes de decidir y alargar
  bloqueos con intentos rechazados. La transacción con las filas bloqueadas es más clara y exacta.
- **Un contador por grupo para los huecos** (en vez de una fila por llamada): no se puede renovar ni caducar cada
  llamada por separado; una API caída dejaría el contador alto.
- **Fallar abierto** (dejar pasar si la base de datos no responde): ver arriba.

## Consecuencias

- Los bloqueos, los pares conocidos y las llamadas en marcha sobreviven a un reinicio y se comparten entre copias de
  la API (pruebas en `integracion-limites.test.ts`: a la vez, tras un «reinicio» con otro pool, fallo cerrado).
- Entrar hace unas consultas más (antes, nada); un turno con la IA, unas pocas más. Insignificante frente al scrypt o a
  la llamada a la IA.
- Las filas de una cuenta (pares conocidos, huecos) se borran con ella (`ON DELETE CASCADE`). Los contadores de
  fallos por correo o IP no tienen cuenta (el correo puede no existir) y caducan solos en 15 minutos.
- `ltech_app` crea la tabla con su migración y es su dueña: `scripts/db/permisos.sql` no necesita nada más.
- `LimitadorIntentos`, `LimitesIA.reservar` y el «liberar» que devuelven son asíncronos: quien los usa espera a
  liberar antes de responder.

## Revisión de seguridad

Una revisión de lo anterior (PR `limites-revision`) encontró cuatro problemas. Ninguno dejaba pasar intentos sin
contar ni gastar la IA de más, pero tres permitían molestar al dueño o al usuario. Lo que cambió y por qué:

### 1. Avalancha al entrar (baja)

**Problema.** `empezar()` abría siempre una transacción y bloqueaba las filas del par, de la IP y del correo con el
`INSERT … ON CONFLICT DO UPDATE` **antes** de mirar si ya estaban bloqueadas. Cientos de intentos a la vez contra un
correo hacían cola en su fila, cada uno con una conexión del pool (10) ocupada hasta 3 s: el dueño, incluso desde su
par conocido, recibía `503`. Y un intento ya rechazado costaba una transacción.

**Cambio.**

- **Comprobación previa sin bloqueos.** Una sola `SELECT` de las tres claves y de la del par conocido, sin transacción:
  si ya está bloqueado (lo normal en un ataque), `429` en ese momento. Solo un intento que no está bloqueado abre la
  transacción con las filas bloqueadas, que vuelve a comprobarlo (la previa puede quedarse vieja, nunca deja pasar
  nada: la que manda es la de dentro) y cuenta el fallo. Con el correo bloqueado, cien intentos a la vez no abren
  ninguna transacción y el dueño entra desde su IP (prueba en `integracion-limites.test.ts`).
- **Escudo por IP en memoria** delante de `/api/auth` (`api/src/escudo.ts`): un cubo de fichas de 30 peticiones por
  minuto por IP, solo para las que cambian algo (`POST`); por encima, `429 demasiadas_peticiones` con `Retry-After`, sin
  tocar la base de datos. Es solo una primera barrera barata: en memoria vale por copia y se pierde al reiniciar, y no
  pasa nada, porque lo que pasa sigue contando en PostgreSQL. Recuerda como mucho 10 000 IP (olvida primero los cubos
  llenos y, si no basta, los más antiguos): un ataque desde muchas direcciones no hace crecer la memoria sin límite.
- **Espera acotada por una conexión**: `connectionTimeoutMillis` del pool = `MS_PLAZO_LIMITES` (3 s). Con el pool lleno,
  la petición recibe `503 base_de_datos_no_disponible` (`Retry-After: 5`) en lugar de esperar sin fin; el manejador de
  errores traduce ese error de `pg` en cualquier ruta (antes habría sido un `500`).

**Un pool aparte para los límites: no.** Lo pensamos y no compensa:

- No protege al dueño: entrar necesita también el pool principal (buscar el usuario, crear la sesión). Con el pool
  principal saturado, entrar falla igual aunque el límite tenga conexiones libres.
- Lo que sí aislaría (que una avalancha de intentos no deje sin conexiones al resto de la API) ya lo resuelven la
  comprobación previa (un intento bloqueado es una consulta corta, sin transacción ni esperas a filas bloqueadas) y el
  escudo por IP. Lo que queda, un ataque repartido entre muchas IP y correos no bloqueados, se para en un proxy o un
  cortafuegos delante, no con más conexiones.
- Serían más conexiones por copia contra el `max_connections` de PostgreSQL, y otro número que ajustar.

**Tampoco** dejamos de contar en la IP y el correo los fallos de un par conocido (eso evitaría que el dueño bloquee
esas filas): con la comprobación previa los atacantes ya no las tienen bloqueadas, y cambiarlo complicaba devolver el
intento a la IP al acertar sin ganar nada medible.

### 2. Hueco huérfano tras el plazo (baja)

**Problema.** `conPlazo` hacía `Promise.race` entre el trabajo y un temporizador, pero no cancelaba el trabajo, y la
espera por una conexión no tenía límite. Si la conexión llegaba tarde, quien pidió ya tenía su `503`, pero la
transacción seguía y podía confirmar un hueco (IA, voz o el turno de una sesión) que nadie iba a liberar: el usuario se
quedaba con `429 ia_ocupada` o `409 sesion_ocupada` hasta 60 s.

**Cambio.** `conPlazo` aborta una `AbortSignal` al vencer el plazo y se la pasa al trabajo. `transaccionLimite` la mira
al conseguir la conexión (si ya ha vencido, la suelta sin empezar) y justo antes del `COMMIT` (si ha vencido, deshace).
Queda un hueco de microsegundos: el `COMMIT` ya enviado cuando vence el plazo. Para ese caso, `reservarHueco` mira la
señal después de confirmar y, si ha vencido, borra el hueco. Junto con `connectionTimeoutMillis`, ninguna espera queda
sin acotar. Pruebas: una conexión que llega tarde y un `COMMIT` que sale tarde no dejan ninguna fila.

### 3. Relojes distintos entre copias (informativo)

**Problema.** Las caducidades se comparaban con el reloj de la API (`ahora()`). Con varias copias, una con el reloj
adelantado vería caducadas las concesiones vivas de otra (y contaría un hueco de más), y su purga las borraría.

**Cambio.** Todo usa el reloj de la base de datos: `caduca_en > now()`, `now() + $1 * interval '1 millisecond'` al
contar un fallo, recordar un par o reservar y renovar un hueco, y `caduca_en <= now()` en `purgarLimites`. Ya no hay
reloj inyectable: las pruebas «adelantan el tiempo» moviendo hacia atrás el `caduca_en` de sus filas
(`adelantarLimites` en `src/pruebas/bd.ts`), que para todas las consultas es lo mismo. La cuota diaria de la IA y de la
voz sigue usando el día UTC de la API: un desfase de segundos a medianoche solo mueve una llamada de un día al otro.

### 4. Turno de una sesión ajena (informativo)

**Problema.** `ocuparSesion` reservaba el hueco de la sesión antes de comprobar que era de quien la pedía. Con el id de
una sesión ajena ocupada, la respuesta era `409 sesion_ocupada` en vez de `404` (decía que existía y que estaba en uso),
y una petición ajena ocupaba el hueco un momento.

**Cambio.** `reservarHueco` acepta una comprobación previa que va **dentro de la misma transacción**, antes del bloqueo
del grupo: `ocuparSesion` comprueba ahí que la sesión es de un perfil del usuario y, si no, `404` sin reservar nada. Al
ir en la misma transacción no abre ninguna carrera nueva (una sesión no cambia de dueño; si se borra entre medias, el
servicio ya responde `404` y el hueco se libera antes de responder).
