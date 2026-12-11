import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "public/sw.js",
    "public/scripts/**",
    "playwright-report/**",
    "test-results/**",
  ]),
  {
    rules: {
      // Строгий контроль якості коду, хуків та React Compiler
      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/no-unsafe-function-type": "error",
      "react-hooks/set-state-in-effect": "error",
      "react-hooks/preserve-manual-memoization": "error",
      "react-hooks/exhaustive-deps": "error",
      // Українська типографіка активно використовує апострофи у JSX-тексті
      "react/no-unescaped-entities": "off",
    },
  },
]);

export default eslintConfig;
