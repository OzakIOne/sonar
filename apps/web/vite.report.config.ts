import { defineConfig, mergeConfig } from "vite";
import base from "./vite.config.ts";

export default mergeConfig(
  base,
  defineConfig({
    build: {
      outDir: "/tmp/sonar-report-out",
      sourcemap: true,
      rolldownOptions: {
        devtools: { mode: "report" },
      },
    },
  }),
);
