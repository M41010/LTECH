import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Solo la lógica pura (src/logica): sin React Native ni módulos nativos. El núcleo, como en Metro.
export default defineConfig({
  resolve: {
    alias: {
      "@nucleo": fileURLToPath(new URL("../web/src/lib", import.meta.url)),
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: { include: ["src/**/*.test.ts"] },
});
