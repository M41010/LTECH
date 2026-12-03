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
- **El reloj** es el de la API (se pasa como parámetro, no `now()`): las pruebas pueden adelantarlo. Con varias copias,
  unos segundos de diferencia entre relojes no importan frente a ventanas de 15 minutos.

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
- Lo que siga en marcha tras el plazo termina solo: como mucho cuenta un intento de más, nunca de menos. Un hueco
  reservado tarde caduca en 60 s.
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
