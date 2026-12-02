import type { NextConfig } from "next";

const enDesarrollo = process.env.NODE_ENV === "development";
/**
 * Con HTTPS (COOKIE_SEGURA=1, el mismo interruptor que la cookie de la API), HSTS: el navegador no vuelve a
 * intentar HTTP. Se decide al compilar (las cabeceras de next.config van al manifiesto de la build): en Docker
 * llega como argumento de construcción (ver Dockerfile y compose.yaml).
 */
const conHttps = process.env.COOKIE_SEGURA === "1";

/**
 * Qué puede cargar y ejecutar la página: solo lo que viene de la propia web (la API va por el mismo
 * origen, /api/*). Next.js necesita scripts y estilos en línea; sin nonces no se pueden quitar sin
 * renunciar a las páginas estáticas. Sí se prohíben los manejadores en atributos (onerror="…"), que
 * ni React ni Next usan y son lo que suele aprovechar un texto inyectado.
 */
const politicaDeContenido = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${enDesarrollo ? " 'unsafe-eval'" : ""}`,
  "script-src-attr 'none'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  // La lectura en voz alta reproduce el audio que devuelve la API desde una URL blob: (ADR 0013).
  "media-src 'self' blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const cabecerasDeSeguridad = [
  { key: "Content-Security-Policy", value: politicaDeContenido },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "same-origin" },
  // El micrófono, solo para la propia web (dictar en el chat, ADR 0013); ningún marco ajeno puede pedirlo. Lo demás, apagado.
  { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=(), payment=(), usb=(), browsing-topics=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  // Un año y sin includeSubDomains, como la API: no impone HTTPS a otros servicios del dominio.
  ...(conHttps ? [{ key: "Strict-Transport-Security", value: "max-age=31536000" }] : []),
];

const nextConfig: NextConfig = {
  // Salida autónoma: la imagen de Docker no necesita todo node_modules (ver Dockerfile).
  output: "standalone",
  // No anuncia con qué está hecha la web.
  poweredByHeader: false,
  // La web no usa next/image: así /_next/image no queda expuesto.
  images: { unoptimized: true },
  // Sin esto, `next dev` añade a AGENTS.md un bloque en inglés («nextjs-agent-rules») cuando detecta un agente de
  // IA, y el árbol queda modificado. AGENTS.md ya manda leer node_modules/next/dist/docs/ (en español), así que se
  // desactiva: ver node_modules/next/dist/docs/01-app/03-api-reference/05-config/01-next-config-js/agentRules.md.
  agentRules: false,
  async headers() {
    return [{ source: "/:ruta*", headers: cabecerasDeSeguridad }];
  },
  // La web y la API comparten origen: /api/* se reenvía a la API y la cookie de sesión es de la web.
  // El destino se fija al compilar (en Docker, http://api:4000; ver Dockerfile).
  async rewrites() {
    return [
      {
        source: "/api/:ruta*",
        destination: `${process.env.API_INTERNAL_URL ?? "http://localhost:4000"}/api/:ruta*`,
      },
    ];
  },
};

export default nextConfig;
