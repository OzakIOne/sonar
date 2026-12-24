import { bundleAnalyzerPlugin } from "/Users/clementcouriol/dev/sonar/node_modules/.pnpm/rolldown@1.5.1/node_modules/rolldown/dist/experimental-index.mjs";
import { defineConfig, mergeConfig } from "vite";
import base from "./vite.config.ts";

export default mergeConfig(
  base,
  defineConfig({
    build: {
      outDir: "/tmp/sonar-analyze",
      rolldownOptions: {
        plugins: [bundleAnalyzerPlugin({ format: "md" })],
      },
    },
  }),
);
