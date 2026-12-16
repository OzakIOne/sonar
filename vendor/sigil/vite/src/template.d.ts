/**
 * `index.html` with Vite's asset tags, for `renderDocument`'s `template`
 * (`sigil({ server })`). Reference these types from the server entry:
 * `/// <reference types="@sigil/vite/template" />`.
 */
declare module "virtual:sigil/template" {
  const template: string
  export default template
}
