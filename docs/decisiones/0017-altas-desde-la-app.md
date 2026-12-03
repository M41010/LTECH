# 0017. Altas desde la app: `cliente: "movil"` también al registrarse

- **Fecha:** 2026-12-03
- **Estado:** aceptada (PR `movil-cuenta`). Amplía el [ADR 0014](0014-sesiones-de-la-app.md) y usa las altas por
  invitación del [ADR 0016](0016-varios-usuarios.md).

## Contexto

Desde el ADR 0016, después de la primera cuenta solo se crean cuentas con una invitación. La app no tenía pantalla
de alta: quien recibía una invitación tenía que crear la cuenta en la web y luego entrar en la app. Al añadirla,
`POST /api/auth/registro` no servía tal cual: exige un `Origin` permitido (la app no manda ninguno) y devuelve la
sesión en una cookie (la app no usa cookies, ADR 0014).

## Decisión

`POST /api/auth/registro` acepta `cliente: "movil"`, igual que `POST /api/auth/entrar`:

- Devuelve `201 { usuario, token }`, **sin cookie**, con una sesión de tipo `movil` (sus plazos y su vía, ADR 0014).
- **Sin cookies y con `cliente: "movil"`, no se exige `Origin`**; la ruta lo decide (como en `entrar`), así que el
  middleware de origen deja pasar `POST /api/auth/registro` sin cookies y la ruta llama a `exigirOrigen` en cualquier
  otro caso (sin `cliente`, con `"web"`, con un valor desconocido o con cualquier cookie).
- Todo lo demás del alta no cambia: invitación de un solo uso, código de la primera cuenta, política de contraseñas y
  límite de intentos.

El razonamiento es el del punto 5 del ADR 0014: el token vuelve en el cuerpo, que otra web no puede leer; no se crea
ninguna credencial que el navegador vaya a mandar solo; y un cuerpo `application/json` desde otro origen necesita una
petición previa de CORS que la API no aprueba. Una web maliciosa podría, como mucho, gastar una invitación que ya
conoce, cosa que también puede hacer abriendo el enlace.

`POST /api/auth/invitacion` (comprobar una invitación antes de enseñar el formulario) sigue exigiendo `Origin`: la app
no la necesita, porque el propio alta dice qué le pasa a la invitación (`invitacion_no_valida` con el motivo).

## Consecuencias

- La app tiene «Crear cuenta» con un campo opcional para el código de invitación (el token del enlace; si se pega el
  enlace entero, la app saca el código de `?invitacion=`).
- Una prueba de `integracion-movil.test.ts` comprueba el alta desde la app y que sin `cliente: "movil"`, con cookies o
  con un cliente desconocido se sigue exigiendo el `Origin`.
