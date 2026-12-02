# movil/ (fase 2, todavía sin código)

App Expo (SDK 58) + Expo Router + React Native, con las rutas en `src/app/`.

- **Expo ha cambiado mucho: no te fíes de lo que recuerdes.** Lee `https://docs.expo.dev/llms.txt` antes de
  escribir código.
- Las dependencias se instalan siempre con `npx expo install`, nunca sueltas con `npm install`.
- La lógica pura se importa del núcleo de la web como `@nucleo/…` (`metro.config.js` resuelve el alias a
  `../web/src/lib`, igual que en ATIAS). No se copia.
- Alcance previsto: sesión diaria (texto y voz), recordatorio diario y repaso de tarjetas.
