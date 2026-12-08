import { DevToolsVite } from "@effect/ui-devtools/node";
import { request as httpRequest } from "node:http";
import { defineConfig, type Plugin } from "vite";

const backend = process.env["SONAR_DEV_BACKEND"] ?? "http://127.0.0.1:8080";
const previewBackend = process.env["SONAR_PREVIEW_BACKEND"];
const devtoolsEnabled = process.env["VITE_SONAR_DEVTOOLS"] !== "off";

const backendProxy = (target: string): Plugin => ({
  name: "sonar-backend-proxy",
  apply: "serve",
  configureServer(server) {
    server.middlewares.use((incoming, outgoing, next) => {
      const url = incoming.url ?? "";
      if (
        url !== "/health" &&
        url !== "/version" &&
        !url.startsWith("/sonar-api/") &&
        !url.startsWith("/share/")
      ) {
        next();
        return;
      }
      const upstreamUrl = new URL(url.replace(/^\/sonar-api/, ""), target);
      const upstream = httpRequest(
        {
          hostname: upstreamUrl.hostname,
          port: upstreamUrl.port,
          path: `${upstreamUrl.pathname}${upstreamUrl.search}`,
          method: incoming.method,
          headers: { ...incoming.headers, host: incoming.headers.host ?? upstreamUrl.host },
        },
        (upstreamResponse) => {
          outgoing.writeHead(upstreamResponse.statusCode ?? 502, upstreamResponse.headers);
          upstreamResponse.pipe(outgoing);
        },
      );
      upstream.on("error", () => {
        outgoing.statusCode = 502;
        outgoing.end("sonar backend unavailable");
      });
      incoming.pipe(upstream);
    });
  },
});

export default defineConfig(({ command }) => ({
  server: { port: 3000 },
  ...(previewBackend === undefined
    ? {}
    : { preview: { proxy: { "/api/": previewBackend, "/share/": previewBackend } } }),
  resolve: { tsconfigPaths: true },
  build: {
    outDir: ".output/public",
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: "vendor-effect",
              test: /[\\/]node_modules[\\/](effect|@typeonce[\\/]effect-machine)[\\/]/,
            },
          ],
        },
      },
    },
  },
  plugins: [
    backendProxy(backend),
    ...(command === "serve" && devtoolsEnabled
      ? [DevToolsVite.plugin({ port: 4785, dispatch: true })]
      : []),
  ],
}));
