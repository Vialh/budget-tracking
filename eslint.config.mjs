import { defineConfig, globalIgnores } from "eslint/config";
import next from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";
import security from "eslint-plugin-security";

export default defineConfig([
  ...next,
  ...nextTypescript,
  { ...security.configs.recommended },
  globalIgnores([
    ".next/**",
    "next-env.d.ts",
    "coverage/**",
    "src/generated/**",
    "public/scan-v1/**",
  ]),
]);
