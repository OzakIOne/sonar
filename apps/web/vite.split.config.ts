import { defineConfig, mergeConfig } from "vite";
import base from "./vite.config.ts";

export default mergeConfig(
  base,
  defineConfig({
    build: {
      outDir: "/tmp/sonar-split-out",
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              { name: "vendor", test: /node_modules|vendor\/sigil/, tags: ["$initial"] },
              { name: "app", tags: ["$initial"] },
            ],
          },
        },
      },
    },
  }),
);
