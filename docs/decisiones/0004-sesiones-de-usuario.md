# 0004. Contraseñas y sesiones de usuario

- **Fecha:** 2026-12-02
- **Estado:** aceptada

## Decisión

- Contraseñas con scrypt (N=2^15, r=8, p=3, mínimo de OWASP), guardadas como `scrypt$N$r$p$sal$clave` para
  poder subir los parámetros. Mínimo 12 caracteres y una lista local de contraseñas filtradas, como en ATIAS.
- Sesión: token aleatorio de 32 bytes en la cookie `ltech_sesion` (`HttpOnly`, `SameSite=Lax`, `Secure` con
  HTTPS). En la base de datos solo se guarda su SHA-256 (`sesiones_auth`).
- Caducan tras 30 días sin uso y, siempre, a los 90 días de entrar. El uso se apunta como mucho una vez por minuto.
- Las peticiones que cambian datos exigen un `Origin` permitido. Límite de intentos al entrar, por IP y por correo.
- Registro: abierto si `REGISTRO_ABIERTO=1` o si todavía no hay ningún usuario. Así me creo la cuenta y queda
  cerrado hasta la fase 4 (varios usuarios).

## Nota (2026-12-02, revisión de seguridad 1)

El límite de intentos va ahora por (IP, correo), por IP y por correo, con la IP real del cliente y sin bloquear
los pares (IP, correo) que ya entraron bien: ver [ADR 0010](0010-ip-real-y-limite-de-intentos.md).

## Nota (2026-12-02, fase 4)

El registro ya no queda simplemente «cerrado» tras la primera cuenta: con `REGISTRO_ABIERTO=0` se entra con una
invitación, la primera cuenta es la del admin y puede exigir `TOKEN_PRIMERA_CUENTA`. Ver
[ADR 0016](0016-varios-usuarios.md).
