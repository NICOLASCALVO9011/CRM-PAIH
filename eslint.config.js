// Lint del CRM: errores comunes de TypeScript y reglas de los hooks de React. Se corre con `npm run lint`.
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";

export default tseslint.config(
  { ignores: ["dist", "node_modules", "public"] },
  {
    files: ["**/*.{ts,tsx}"],
    extends: [tseslint.configs.recommended],
    plugins: { "react-hooks": reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "@typescript-eslint/no-explicit-any": "off",
      // Nada de ventanas del navegador (confirm, alert, prompt): se usa useConfirmar() de src/components/Confirmar.tsx.
      "no-alert": "error",
    },
  },
);
