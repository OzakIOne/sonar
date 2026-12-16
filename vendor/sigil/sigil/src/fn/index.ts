/**
 * Server functions: `ServerFn.make(name, { payload, success, error })`
 * defines one (`payload` is the fields of a struct, which the form's fields
 * decode with too, through its form encoding); `fn.button(send)` makes a
 * submit button post its form to its own function; `ServerFn.layerClient`
 * runs calls from the browser, `ServerFn.layerInPlace` runs the handlers
 * outside a request (tests, scripts).
 */
export * as ServerFn from "./api.ts"
export { ServerFnError, ServerFns } from "./fn.ts"
