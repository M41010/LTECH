# 0016. Varios usuarios: roles, altas por invitación y la cuenta propia

- **Fecha:** 2026-12-02
- **Estado:** aceptada (fase 4, migración `009_varios_usuarios`). Completa el [ADR 0004](0004-sesiones-de-usuario.md) y
  resuelve el riesgo de la primera cuenta («Antes de exponer la web» en `SECURITY.md`).

## Contexto

Hasta ahora LTECH era de una persona: el registro estaba abierto mientras no hubiera ninguna cuenta (la primera era la
del dueño) y luego quedaba cerrado salvo con `REGISTRO_ABIERTO=1`, que lo abre a cualquiera. Para que lo usen unas
cuantas personas más (familia, amigos, un grupo pequeño) hacen falta tres cosas:

1. **Decidir quién entra** sin abrir el registro a todo internet.
2. **Que cada persona controle su cuenta**: cambiar la contraseña, llevarse sus datos y borrarlos (derechos de acceso,
   portabilidad y supresión del RGPD, arts. 15, 17 y 20).
3. **Que nadie vea lo de otro**, incluido quien administra: las transcripciones son lo más personal que guarda LTECH.

Y un riesgo que ya estaba apuntado: si la web se expone antes de crear la primera cuenta, quien llegue primero se queda
con ella (y con ella, ahora, con el rol de admin).

## Decisión

### Roles

`usuarios.rol`: `admin` o `alumno`. La primera cuenta es `admin`; al migrar, la cuenta más antigua (la del dueño) pasa
a `admin` y las demás, si las hubiera, a `alumno`. El rol viaja con la sesión (se lee de la base de datos en cada
petición, en la misma consulta que la sesión) y `requiereAdmin` lo exige en `/api/admin/*`: a cualquier otra cuenta,
`403 solo_admin`. No hay endpoint para cambiar roles: con tan pocas cuentas, se hace en la base de datos.

**Qué puede el admin:** crear, listar y anular invitaciones, y ver la lista de cuentas (nombre, correo, rol, fecha de
alta y último uso). **Qué no puede:** leer nada de nadie. No hay ningún endpoint de admin que toque perfiles, sesiones,
mensajes, errores, tarjetas ni evaluaciones, y el resto de endpoints comprueban el dueño como siempre (lo ajeno es
`404`, como lo que no existe). Las pruebas de `integracion-aislamiento.test.ts` lo comprueban también para el admin.

`usuarios.ultimo_uso` se apunta al entrar y junto con el de la sesión (como mucho una vez por minuto): las sesiones se
borran al salir, así que no basta con mirarlas.

### Altas por invitación

Con `REGISTRO_ABIERTO=0` (el valor por defecto), una cuenta nueva necesita una **invitación**:

- **Token aleatorio de 32 bytes** (base64url), como el de las sesiones. En la base de datos solo va su **SHA-256**: una
  copia de la base de datos no sirve para registrarse. El token solo se ve una vez, en la respuesta que lo crea.
- **Un solo uso**: el alta bloquea la fila (`FOR UPDATE`) dentro de la transacción y la marca como usada por la cuenta
  nueva. Dos altas a la vez con el mismo enlace: una sale bien y la otra recibe `403 invitacion_no_valida`.
- **Caduca**: 7 días por defecto, entre 1 y 30.
- **Opcionalmente atada a un correo**: entonces solo vale para ese correo (`403 invitacion_otro_correo`).
- Se **anula** desde la web (`DELETE /api/admin/invitaciones/:id`). Una usada no se anula (ya no sirve).
- El enlace es `…/registro?invitacion=<token>`. La web lo comprueba con `POST /api/auth/invitacion` (el token va en el
  cuerpo, no en ninguna URL de la API, cuyos registros solo apuntan la ruta) y lo quita de la barra de direcciones y del
  historial en cuanto lo tiene en memoria. `Referrer-Policy: same-origin` evita que salga a otro sitio.
- Los motivos se dicen (`no existe`, `ya se ha usado`, `anulada`, `caducada`): quien pregunta ya tiene el token, así
  que no aprende nada nuevo, y el mensaje le dice qué hacer.
- **Sin web**: `node scripts/crear-invitacion.mjs [--correo …] [--dias …]` la crea dentro del contenedor `api`
  (`dist/crear-invitacion.js`, que esbuild empaqueta junto al servidor) y escribe el enlace.

Borrar la cuenta que creó una invitación o la que la usó borra la invitación (con ella se va el correo invitado). Las
caducadas o anuladas sin usar se purgan a los 30 días, con las sesiones caducadas.

### La primera cuenta (`TOKEN_PRIMERA_CUENTA`)

Si `TOKEN_PRIMERA_CUENTA` está definido (20 caracteres o más), la primera cuenta solo se crea con ese código (o con una
invitación creada desde la consola, que ya exige acceso al servidor). Se compara en tiempo constante y los intentos
cuentan en el límite de intentos de entrar (5 fallos desde una IP → 15 minutos, ADR 0010). Sin la variable, todo sigue
como antes: quien llegue primero; por eso la web solo se publica en `127.0.0.1` por defecto. `estado-registro` dice
`{ abierto, primeraCuenta, pideToken }` y la web pide el código cuando toca.

No se genera solo en `preparar-env.mjs`: obligaría a abrir el `.env` para la primera cuenta incluso en un equipo propio
sin exponer, que es el uso normal. Se recomienda en `SECURITY.md` antes de exponer la web.

### La cuenta propia (`/api/cuenta`)

- **Cambiar el nombre** (`PATCH`).
- **Cambiar la contraseña** (`PUT /contrasena`): pide la actual y aplica la política de contraseñas nuevas; al
  cambiarla se **cierran todas las demás sesiones** (web y app) y la de la petición sigue abierta.
- **Exportar mis datos** (`GET /exportacion`): un JSON descifrado con la cuenta, las sesiones abiertas (sin tokens),
  el uso diario de la IA y de la voz, y cada perfil con su progreso en el currículo, evaluaciones, errores con sus
  apariciones, tarjetas con sus repasos y sesiones con mensajes, análisis e instrucciones del tutor. Se escribe por
  partes (una sesión cada vez, respetando la contrapresión del socket) dentro de una transacción `REPEATABLE READ READ
  ONLY`: una sola foto, aunque la cuenta tenga años de sesiones. Si algo falla a mitad, la conexión se corta y el archivo
  queda incompleto (no es JSON válido) en vez de parecer completo.
- **Borrar la cuenta** (`DELETE`): pide la contraseña y borra la fila de `usuarios`; todo lo demás cuelga de ella con
  `ON DELETE CASCADE` (perfiles, sesiones, mensajes, análisis, errores, tarjetas, evaluaciones, progreso, sesiones de la
  web y de la app, uso de la IA y de la voz, invitaciones). Las sesiones desaparecen en la misma transacción, así que los
  tokens de la web y de la app dejan de valer **al instante**. El **último admin** no puede borrarse si quedan otras
  cuentas (`409 ultimo_admin`): nadie podría invitar ni ver la lista. Si es la única cuenta, sí, y LTECH vuelve a estar
  «sin primera cuenta». La comprobación va con el mismo bloqueo consultivo que las altas.
- **Límite de intentos** de la contraseña actual (cambiar y borrar), **por cuenta**: 5 fallos → 15 minutos. Con una
  sesión robada no se puede adivinar la contraseña probando. Un fallo es `403 contrasena_incorrecta` (no 401: la sesión
  sigue valiendo y la web no debe mandar a «Entrar»).

## Alternativas descartadas

- **Registro abierto con aprobación del admin**: deja crear cuentas a cualquiera (y gastar scrypt y filas) para luego
  rechazarlas. La invitación decide antes.
- **Invitaciones por correo electrónico**: LTECH no manda correos (ni servidor SMTP ni proveedor): el admin copia el
  enlace y lo manda por donde quiera.
- **Que el admin pueda borrar cuentas ajenas o ver su progreso**: no hace falta para un grupo pequeño y abre la puerta
  a leer lo ajeno. Cada cuenta se borra a sí misma.
- **Guardar el token de la invitación cifrado** (para poder volver a enseñarlo): un hash basta y una copia de la base
  de datos no sirve para nada. Si se pierde el enlace, se anula y se crea otro.

## Consecuencias

- Un admin que pierde el acceso deja la instancia sin nadie que invite hasta que se cambie un rol en la base de datos
  (`UPDATE usuarios SET rol = 'admin' WHERE correo = …`). Para varios admins se hace igual.
- El límite de intentos de `/api/cuenta` vive en memoria, como el de entrar (ADR 0010): con varias copias de la API
  habría que llevarlo a la base de datos. Hecho en el [ADR 0019](0019-limites-en-la-base-de-datos.md).
- El JSON exportado lleva todo lo que el alumno ha escrito, en claro: la web lo explica antes de descargarlo.
