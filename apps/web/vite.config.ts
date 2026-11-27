import { request as httpRequest } from "node:http";
import { tanstackStart } from "@tanstack/solid-start/plugin/vite";
import { nitro } from "nitro/vite";
import { defineConfig, type Plugin } from "vite";
import viteSolid from "vite-plugin-solid";

const backend = process.env["SONAR_DEV_BACKEND"] ?? "http://127.0.0.1:8080";

const backendProxy = (target: string): Plugin => ({
  name: "sonar-backend-proxy",
  apply: "serve",
  configureServer(server) {
    server.middlewares.use((incoming, outgoing, next) => {
      const url = incoming.url ?? "";
      if (url !== "/health" && url !== "/version" && !url.startsWith("/sonar-api/")) {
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
          headers: { ...incoming.headers, host: upstreamUrl.host },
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

export default defineConfig({
  server: { port: 3000 },
  resolve: { tsconfigPaths: true },
  plugins: [backendProxy(backend), tanstackStart(), viteSolid({ ssr: true }), nitro()],
});
