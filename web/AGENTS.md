# web/

Next.js 16 + React 19 + Tailwind 4 + TanStack Query + lucide-react. Pruebas con Vitest.

**Next.js 16 no es el que recuerdas.** Antes de escribir código, lee la guía de la versión instalada en
`node_modules/next/dist/docs/` (rutas, `proxy`, `rewrites`, caché, `params` asíncronos, etc.). Esta guía es la que
sustituye al bloque `nextjs-agent-rules` que `next dev` escribiría aquí: está desactivado con `agentRules: false` en
`next.config.ts` para que `next dev` no modifique este archivo.

```powershell
npm ci
npm run dev        # http://localhost:3000; /api/* se reenvía a API_INTERNAL_URL (por defecto http://localhost:4000)
npm test           # vitest run
npm run tipos      # tsc --noEmit
npm run nucleo     # tsc -p tsconfig.nucleo.json: el núcleo compila sin DOM ni Node
npm run lint
```

## Estructura

- `src/app/`: rutas (App Router). Textos de la interfaz en español.
- `src/lib/`: **núcleo compartido** con la API y la app (ADR 0002): tipos del contrato, MCER, FSRS, currículo. Sin
  dependencias de npm, sin DOM, sin Node, sin red. Todo archivo del núcleo se añade a `tsconfig.nucleo.json`.
  Lo que use el navegador (cliente HTTP, hooks) va en `src/cliente/`, no en `src/lib/`.
- `src/cliente/`: `api.ts` (fetch con `credentials: "include"` y errores tipados), hooks de TanStack Query y el
  lector del streaming SSE.
- `src/componentes/`: componentes de interfaz. Las pantallas están en `pantallas/`, `cuenta/`, `sesion/` y
  `resumen/` y `repaso/`; las piezas comunes (Boton, Campo, Dialogo, Estados, Niveles…) en la raíz.
- `src/pruebas/`: ayudas de las pruebas de componentes (`pintar`, `simularApi`).

## Rutas y datos

- `src/app/(cuenta)/`: `/entrar` y `/registro` (con `?invitacion=`), sin sesión. `src/app/(app)/`: el resto, con `MarcoApp`
  (también `/cuenta` y `/admin`, ADR 0016: la API decide quién es admin; la web solo esconde el enlace).
- Cada `page.tsx` es de servidor (título con `metadata`, `await params`) y pinta una pantalla de cliente
  que recibe el id por props. No hay `proxy`: la sesión la decide la API.
- `ip-real.cjs` (raíz de `web/`) se carga con `node --require` antes que Next: borra las cabeceras de IP que
  mande el cliente y pone `X-Forwarded-For` con la IP del socket, que la API usa para el límite de intentos (ADR
  0010). Con `npm run dev` fuera de Docker no se carga (solo afecta a peticiones locales).
- Datos solo con TanStack Query y los hooks de `src/cliente/consultas.ts` (claves en `claves`). Todo lo de
  un perfil cuelga de `["perfil", id]`: tras crear, terminar o borrar sesiones se invalida con
  `invalidarPerfil`.
- Un 401 de sesión en cualquier consulta o cambio lleva a `/entrar?volver=…` (`vigilarSesion` en
  `Proveedores`). Lo que no pasa por TanStack Query (el streaming) usa `useComprobarSesion()`. `volver` se
  valida con `volverSeguro` (solo rutas internas).
- La lógica sin React va aparte y con pruebas: `cliente/chat.ts` (reducer del chat), `cliente/repaso.ts`
  (reducer del repaso, atajos e intervalos), `cliente/voz.ts` (grabación, palabras dudosas, preferencia de lectura y
  reproductor por partes; ADR 0013), `lib/lectura.ts` (texto para leer en voz alta), `cliente/reglas.ts`,
  `cliente/navegacion.ts`, `cliente/formularios.ts`, `cliente/progreso.ts` (calendario, escalas, ejes y textos del
  panel de progreso), `lib/enfasis.ts`, `lib/markdown.ts`.
- La zona horaria del navegador va en `?zona=` de la lista de perfiles, el detalle y el progreso; `simularApi` la
  quita de la clave en las pruebas (cambia según la máquina).

## Interfaz

- Colores solo con los tokens de `globals.css` (`bg-superficie`, `text-tinta-suave`, `bg-resalte`…), que
  cambian solos en modo oscuro. Títulos con la clase `titulo` (Newsreader) y niveles con `cifra`.
- Iconos de lucide-react con `aria-hidden`; el texto va al lado o en `aria-label`.
- Confirmaciones con `Dialogo` (sobre `<dialog>`), nunca `window.confirm`/`alert`.
- Texto del tutor siempre con `<Enfasis>` (una línea) o `<TextoRico>` (mensajes: encabezados, listas y plegables de
  `lib/markdown.ts`): nada de `dangerouslySetInnerHTML`.
- Cada consulta pinta sus tres estados: `Cargando` + `Hueco`, `ErrorCarga` (con reintentar) y `Vacio`.
- Gráficos en SVG propio (`componentes/progreso/`), sin librerías: colores de `--serie-*` y `--calor-*`
  (validados en claro y oscuro), tooltip también con el teclado y una tabla o resumen con los mismos datos.
- Pruebas de componentes en `*.test.tsx` con `// @vitest-environment jsdom` y `vi.mock` de
  `next/navigation` y `next/link`.

## Reglas

- La web solo habla con `/api/*` (mismo origen). El contrato está en `../docs/API.md`.
- Los mensajes de error que se muestran son los que manda la API (`error.mensaje`); si no hay, uno concreto
  en español.
- Accesible: etiquetas en los formularios, foco visible, contraste suficiente, y funciona con teclado.
- Móvil (360–414 px): nada desborda en horizontal (las tablas van en una caja `overflow-x-auto` con `role="region"`,
  `aria-label` y `tabIndex={0}`), objetivos táctiles de 44 px (lo más pequeño solo con `sm:pointer-fine:`), y el borde
  de los controles con `border-borde-control` (3:1). `src/app/paleta.test.ts` comprueba el contraste de la paleta.
