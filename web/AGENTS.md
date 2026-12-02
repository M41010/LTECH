# web/

Next.js 16 + React 19 + Tailwind 4 + TanStack Query + lucide-react. Pruebas con Vitest.

**Next.js 16 no es el que recuerdas.** Antes de escribir código, lee la guía de la versión instalada en
`node_modules/next/dist/docs/` (rutas, `proxy`, `rewrites`, caché, `params` asíncronos, etc.).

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
- `src/componentes/`: componentes de interfaz.

## Reglas

- La web solo habla con `/api/*` (mismo origen). El contrato está en `../docs/API.md`.
- Los mensajes de error que se muestran son los que manda la API (`error.mensaje`); si no hay, uno concreto
  en español.
- Accesible: etiquetas en los formularios, foco visible, contraste suficiente, y funciona con teclado.
