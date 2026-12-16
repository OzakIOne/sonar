/**
 * Tests that drive the app as a user does, at unit speed: `const scene =
 * yield* Scene.make(RouterView(), { url, layers })`, then steps
 * (`scene.click(role("button", { name: "Save" }))`) and assertions
 * (`scene.expect(text("Saved")).toBeVisible`), each settled first.
 * `Scene.renderPage(href, { root, pages }, { layers })` renders a page as
 * the server would, under the same `TestClock`.
 */
export * as Scene from "./api.ts"
export { SceneError } from "./scene.ts"
export {
  label,
  type Locator,
  role,
  type RoleOptions,
  text,
  type TextMatch,
} from "./locator.ts"
export { check, type CheckOptions } from "./check.ts"
