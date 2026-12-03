# movil/

App móvil de LTECH (Expo SDK 58): la sesión de hoy con el tutor (texto en streaming y, si la instalación tiene voz,
dictado y lectura en voz alta), el resumen, el repaso de tarjetas y un recordatorio diario. Usa la misma cuenta y los mismos datos que la web. Guía para agentes y estructura:
`AGENTS.md`. Cómo se autentica: [ADR 0014](../docs/decisiones/0014-sesiones-de-la-app.md).

## Arrancarla contra el stack local

1. Arranca LTECH con Docker (`docker compose up -d` en la raíz) y crea tu cuenta y un idioma en la web.
2. La web publica el puerto solo en `127.0.0.1:3300`, así que el teléfono no la ve. Para probar desde el teléfono en tu
   red local, publícala también en la IP del PC, por ejemplo con un `compose.override.yaml` (no se sube):

   ```yaml
   services:
     web:
       ports: !override
         - "0.0.0.0:3300:3000"
   ```

   Hazlo solo en una red de confianza y **después** de crear tu cuenta (ver `SECURITY.md`). Abre el puerto 3300 en el
   cortafuegos de Windows para la red privada.
3. En `movil/`, copia `.env.example` a `.env` y pon la IP de tu PC en la red local:
   `EXPO_PUBLIC_API_URL=http://192.168.1.20:3300` (`ipconfig` la dice). También se puede cambiar dentro de la app,
   en «Entrar» → «Cambiar».
4. `npm ci` y `npm start`.
   - **Expo Go**: escanea el QR con la app Expo Go (Android) o la cámara (iOS). Todo funciona en Expo Go, también el
     recordatorio (son notificaciones locales; las remotas no se usan).
   - **Build de desarrollo**: `npx expo run:android` (o `run:ios` en un Mac), o `npx eas-cli@latest build --profile
     development`. Con un build de desarrollo, `http://` a la IP local funciona en Android (el manifiesto de depuración
     lo permite) y en iOS (`NSAllowsLocalNetworking`).
5. Entra con tu correo y tu contraseña de la web. Si te han invitado y aún no tienes cuenta, «Crear cuenta» la crea
   desde la app con el código (o el enlace entero) de la invitación.

La versión web (`npm run web`) sirve para desarrollar, pero el navegador no deja que una página de otro origen
(`localhost:8081`) mande `Authorization` a la web de LTECH (la API no tiene CORS a propósito): hace falta servir las
dos desde el mismo origen, por ejemplo con un proxy que mande `/api/*` a la API y el resto a Metro. En la versión web
no hay recordatorio y el token va en `localStorage`: no es para usarla de verdad.

## Voz

Si LTECH corre con el perfil `voz` (`docker compose --profile voz up -d --build`, ver el README de la raíz) y
`GET /api/capacidades` dice `voz: true`, el chat enseña el micrófono, «Escuchar» en cada mensaje del tutor y el
interruptor «Leer respuestas en voz alta» ([ADR 0018](../docs/decisiones/0018-voz-en-la-app.md)):

- **Dictar**: pulsa el micrófono para empezar y otra vez para terminar (como mucho 60 s). La primera vez, la app explica
  para qué lo quiere antes de que el sistema pregunte; si lo deniegas y el sistema ya no deja preguntar, ofrece abrir
  los ajustes. La grabación (M4A/AAC) se manda a la transcripción de la API y **se borra del teléfono** al momento. El
  texto queda en la caja para revisarlo, con las palabras dudosas enumeradas debajo, y se envía como mensaje por voz.
- **Escuchar**: el audio de cada parte se pide en Ogg (Android) o WAV (iOS, que no reproduce Ogg), se escribe en la
  caché, suena y se borra.
- Funciona en **Expo Go** (que ya trae `expo-audio`) y en un build de desarrollo. En un build propio, el plugin de
  `expo-audio` de `app.json` pone el texto del permiso de iOS y el permiso `RECORD_AUDIO` de Android. En la versión
  web de la app no hay voz.

## Una build para publicar

Exige `https://` en `EXPO_PUBLIC_API_URL` (y en la pantalla «Servidor»): con `http://` el token y lo que escribes
irían sin cifrar. Necesitas la web de LTECH detrás de HTTPS (`COOKIE_SEGURA=1`).

## Comprobaciones

```powershell
npm run lint; npm run tipos; npm test
npx expo-doctor
npx expo export --platform android   # que el bundler empaqueta sin errores
```

`node scripts/ci.mjs movil` (en la raíz) pasa lint, tipos y pruebas.
