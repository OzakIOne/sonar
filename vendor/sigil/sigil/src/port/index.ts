/**
 * Typed ports: `Port.make({ name, incoming, outgoing })` declares one;
 * `Port.app(...ports)` connects them to JS land, `Port.layerSocket(port)`
 * to an Effect `Socket` and `Port.layerEventSource(port, url)` to
 * server-sent events, which the server sends with `Port.serve(port, …)`.
 * `Port.Status` is the Schema of a connection's status
 * (`port.status(self, toEvent)`).
 */
export * as Port from "./api.ts"
