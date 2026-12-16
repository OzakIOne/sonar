/**
 * For host and adapter authors, not apps: what builds views without the
 * builder (`view`, `element`, `nodes`), mounts them on a `Host` (`mount`,
 * `mountUnsafe`, `makeRuntime`, `withHost`), the owner tree, a machine
 * handle's pieces for another renderer (`makeSenders`, `makeElements`), and
 * the DOM and tree hosts with their nodes.
 */
export {
  type Content,
  element,
  type Host,
  type HostNode,
  isView,
  mountUnsafe,
  nodes,
  type Props,
  view,
  withHost,
} from "../render/view.ts"
export { makeRuntime, mount } from "../render/scoped.ts"
export { inertEffects } from "../render/platform.ts"
export { getOwner, owner, type Owner, runWithOwner } from "../signal/core.ts"
export { makeElements, makeSenders } from "../machine/machine.ts"
export { domHost } from "../dom/host.ts"
export type { Handler } from "../dom/h.ts"
export type { EventProp } from "../dom/events.ts"
export {
  makeElement,
  makeRoot,
  treeHost,
  type TreeElement,
  type TreeFragment,
  type TreeMarker,
  type TreeNode,
  type TreeParent,
  type TreeText,
} from "../tree/host.ts"
