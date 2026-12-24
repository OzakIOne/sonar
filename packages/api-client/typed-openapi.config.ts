import { defineConfig } from "typed-openapi";

export default defineConfig({
  input: "../../docs/spec/contract/openapi.yaml",
  output: "src/generated.ts",
  runtime: "effect",
  schemasOnly: true,
  validation: "loose",
});
