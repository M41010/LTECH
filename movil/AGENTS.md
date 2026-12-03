# movil/

App Expo (SDK 58) + Expo Router + React Native, con las rutas en `src/app/`. Cómo arrancarla: `README.md`.

- **Expo ha cambiado mucho: no te fíes de lo que recuerdes.** Lee `https://docs.expo.dev/llms.txt` (y la versión de
  la documentación del SDK de `package.json`) antes de escribir código.
- Las dependencias se instalan siempre con `npx expo install`, nunca sueltas con `npm install` (lo que fija Expo se
  sube con el SDK: `npx expo install --fix` y `npx expo-doctor`, como en ATIAS). `typescript` y `@types/react` van en
  la versión que pide `expo-doctor`.
- La lógica pura se importa del núcleo de la web como `@nucleo/…` (`metro.config.js` resuelve el alias a
  `../web/src/lib`; `tsconfig.json` y `vitest.config.mts` tienen el mismo). No se copia.

```powershell
npm ci
npm start          # expo start (Expo Go o build de desarrollo)
npm run web        # versión web, solo para desarrollar
npm run lint       # expo lint
npm run tipos      # tsc --noEmit
npm test           # vitest run (src/logica)
npx expo-doctor
```

## Estructura

- `src/app/`: rutas. `_layout.tsx` (fuentes, TanStack Query, sesión y `Stack.Protected`), `entrar.tsx`, `registro.tsx`
  (crear cuenta con invitación), `servidor.tsx`, `(app)/` (pestañas «Hoy» y «Ajustes»), `cuenta.tsx` (contraseña,
  exportar, salir y borrar), `sesion/[id].tsx` (chat), `resumen/[id].tsx` y `repaso/[perfilId].tsx`.
- `src/logica/`: **todo lo que no es React**, con pruebas de Vitest: `api.ts` (cliente con `Authorization: Bearer` y
  `fetch` inyectado, errores tipados), `sse.ts` (analizador SSE incremental y eventos del tutor, con y sin streaming),
  `chat.ts` y `repaso.ts` (reducers), `recordatorio.ts` (ajustes, texto y permiso), `url.ts` (dirección del servidor),
  `inicio.ts` (sesión de hoy, racha, textos), `cuenta.ts` (alta con invitación, contraseña, exportación y borrado) y
  `voz.ts` (grabación, permiso, transcripción, palabras dudosas, preferencia de lectura y reproductor por partes) y
  `temporales.ts` (nombres de las grabaciones y cuáles se barren de la carpeta de `expo-audio`).
- `src/voz.ts`: lo nativo de la voz (ADR 0018): grabar con `expo-audio`, archivos temporales en `cache/voz/` que se
  borran siempre (y las grabaciones `ltech-voz-*.m4a` de la carpeta del grabador), reproductor y preferencia «Leer
  respuestas en voz alta».
- `src/exportar.ts`: guardar la exportación en la caché (`expo-file-system`) y compartirla (`expo-sharing`). La copia
  se borra al arrancar, al entrar y salir de «Tu cuenta» y al cerrar la sesión.
- `src/sesion.tsx`: servidor, token (en SecureStore) y cliente de la API para toda la app. `src/consultas.ts`: hooks de
  TanStack Query. `src/recordatorio.ts`: `expo-notifications`. `src/almacen.ts`: SecureStore (web: `localStorage`).
- `src/ui/`: piezas comunes (`basicos.tsx`) y `TextoRico.tsx` (Markdown seguro y énfasis del núcleo).
- `src/tema.ts`: colores de la web en claro y oscuro (`useTema`), letras, tamaños y `PULSABLE` (48).

## Reglas

- La sesión va en `Authorization: Bearer`, nunca en cookies (`credentials: "omit"`), y el token solo en SecureStore
  (ADR 0014). Nada de tokens, mensajes ni tareas en `console.log`.
- Fuera de desarrollo, solo `https://` (`logica/url.ts`).
- Colores solo de `useTema()`; texto del tutor siempre con `TextoRico` o `Enfasis` (nunca HTML).
- Accesible: `accessibilityRole` y `accessibilityLabel` en todo lo que se pulsa, áreas táctiles de 48 o más, errores
  con `accessibilityRole="alert"`. Confirmaciones dentro de la pantalla (no `Alert.alert`, que no existe en la web).
- Lo que se pueda probar sin teléfono va en `src/logica/` con su `*.test.ts`.
- Ningún audio se queda en el teléfono: cada grabación y cada parte leída se borran en cuanto se han usado, y al
  arrancar se barre lo que un cierre inesperado haya dejado. Lo mismo con la exportación (JSON en claro).
