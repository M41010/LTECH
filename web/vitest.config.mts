import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Pruebas del núcleo y del cliente en Node (fetch, Response, ReadableStream y TextDecoder vienen de
// serie). Las de componentes (*.test.tsx) piden jsdom con «// @vitest-environment jsdom» al principio.
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
