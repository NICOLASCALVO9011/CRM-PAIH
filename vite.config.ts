import { readdirSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

/**
 * Lista de actualizaciones de la base (supabase/migrations) que trae esta versión del CRM.
 * Solo los nombres de archivo, no su contenido: Configuración › Sistema los compara con los ya aplicados.
 */
function migraciones(): Plugin {
  const id = "virtual:migraciones";
  return {
    name: "migraciones",
    resolveId: (x) => (x === id ? "\0" + id : undefined),
    load(x) {
      if (x !== "\0" + id) return;
      const archivos = readdirSync("supabase/migrations").filter((f) => /^\d{14}_.+\.sql$/.test(f)).sort();
      return `export default ${JSON.stringify(archivos)};`;
    },
  };
}

export default defineConfig({
  plugins: [react(), migraciones()],
  server: { port: 5173 },
  build: { chunkSizeWarningLimit: 700 },
});
