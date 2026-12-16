import { it } from "@effect/vitest"
import { Context, Effect, Schema, Scope } from "effect"
import { expect } from "vitest"
import { h, render } from "sigil/dom"
import {
  component,
  For,
  type Inside,
  type Members,
  members,
  provideService,
  Show,
  type View,
} from "sigil/render"
import { useMachine, valueMachine } from "sigil/machine"
import type { Accessor } from "sigil/signal"
// test driver: a plain signal stands for a parent's changing prop
import { signal } from "../src/signal/core.ts"

type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false

/** What an `AvatarGroup` gives its avatars: their size. */
class AvatarSize extends Context.Service<
  AvatarSize,
  { readonly px: Accessor<number> }
>()("test/AvatarSize") {}

const Avatar = component(
  { tag: "Avatar", inside: "AvatarGroup" },
  (props: { readonly name: string }) =>
    Effect.gen(function* () {
      const size = yield* AvatarSize
      return h.span(
        { class: "avatar", "data-px": () => String(size.px()) },
        props.name,
      )
    }),
)

const AvatarGroup = component(
  { tag: "AvatarGroup" },
  (props: {
    readonly px: Accessor<number>
    readonly children: Members<"AvatarGroup", string, never, AvatarSize>
  }) =>
    h.div(
      { class: "group" },
      members(
        "AvatarGroup",
        props.children,
        Context.make(AvatarSize, { px: props.px }),
      ),
    ),
)

const sizes = (container: HTMLElement) =>
  [...container.querySelectorAll(".avatar")].map(
    (avatar) => `${avatar.textContent}:${avatar.getAttribute("data-px")}`,
  )

it.effect("a parent provides a service to its members", () =>
  Effect.gen(function* () {
    const px = signal(32)
    const group = AvatarGroup({
      px,
      children: [Avatar({ name: "Ada" }), Avatar({ name: "Bo" })],
    })
    const types: [
      Equals<
        ReturnType<typeof Avatar>,
        View<Inside<"AvatarGroup", "Avatar">, never, AvatarSize | Scope.Scope>
      >,
      // The group provides it: nothing above has to.
      Equals<typeof group, View<"AvatarGroup", never, Scope.Scope>>,
    ] = [true, true]
    void types
    const container = document.createElement("div")
    yield* render(h.main(group), container)
    expect(sizes(container)).toEqual(["Ada:32", "Bo:32"])
    // The service holds an accessor of the parent's prop: members follow it.
    px.set(48)
    expect(sizes(container)).toEqual(["Ada:48", "Bo:48"])
  }).pipe(Effect.scoped),
)

const PlainGroup = component(
  { tag: "AvatarGroup" },
  (props: { readonly children: Members<"AvatarGroup"> }) =>
    h.div(members("AvatarGroup", props.children)),
)

/** Declares that its members may need `AvatarSize`, but does not provide it. */
const ForgetfulGroup = component(
  { tag: "AvatarGroup" },
  (props: {
    readonly children: Members<"AvatarGroup", string, never, AvatarSize>
  }) => h.div(members("AvatarGroup", props.children)),
)

it("a member that reads it compiles only in a parent that provides it", () => {
  // @ts-expect-error `PlainGroup` does not let its members need `AvatarSize`
  PlainGroup({ children: Avatar({ name: "Ada" }) })
  // A parent that lets them need it but does not provide it needs it
  // itself, so `render` requires it (forbidden/parent-does-not-provide.ts).
  const forgetful = ForgetfulGroup({ children: Avatar({ name: "Ada" }) })
  const leaks: Equals<
    typeof forgetful,
    View<"AvatarGroup", never, AvatarSize | Scope.Scope>
  > = true
  void leaks
})

/** A member that is a compound parent too: a nested group. */
const Subgroup = component(
  { tag: "Subgroup", inside: "AvatarGroup" },
  (props: { readonly children: View<"AvatarGroup", never, Scope.Scope> }) =>
    props.children,
)

it.effect("the nearest provider wins", () =>
  Effect.gen(function* () {
    const container = document.createElement("div")
    yield* render(
      AvatarGroup({
        px: () => 48,
        children: [
          Avatar({ name: "Ada" }),
          Subgroup({
            children: AvatarGroup({
              px: () => 16,
              children: Avatar({ name: "Bo" }),
            }),
          }),
          Avatar({ name: "Cy" }),
        ],
      }),
      container,
    )
    expect(sizes(container)).toEqual(["Ada:48", "Bo:16", "Cy:48"])
  }).pipe(Effect.scoped),
)

it.effect("a parent's provision replaces one from above", () =>
  Effect.gen(function* () {
    const container = document.createElement("div")
    yield* render(
      h.main(
        provideService(
          h.section(
            AvatarGroup({ px: () => 24, children: Avatar({ name: "Ada" }) }),
          ),
          AvatarSize,
          { px: () => 99 },
        ),
      ),
      container,
    )
    expect(sizes(container)).toEqual(["Ada:24"])
  }).pipe(Effect.scoped),
)

// Tabs: the parent's machine state, shared with members two levels down.
const selection = valueMachine({
  name: "selection",
  schema: Schema.String,
  initial: "a",
  events: { Select: { value: Schema.String } },
  on: { Select: (_, { value }) => value },
})

class TabsContext extends Context.Service<
  TabsContext,
  {
    readonly selected: Accessor<string>
    readonly select: (value: string) => void
  }
>()("test/TabsContext") {}

const Tab = component(
  { tag: "Tab", inside: "TabList" },
  (props: { readonly value: string }) =>
    Effect.gen(function* () {
      const tabs = yield* TabsContext
      return h.button(
        {
          role: "tab",
          "aria-selected": () => String(tabs.selected() === props.value),
          onClick: () => tabs.select(props.value),
        },
        props.value,
      )
    }),
)

/** Passes `TabsContext` through: its members need it, so it needs it too. */
const TabList = component(
  { tag: "TabList", inside: "Tabs" },
  (props: {
    readonly children: Members<"TabList", "Tab", never, TabsContext>
  }) => h.div({ role: "tablist" }, members("TabList", props.children)),
)

const TabPanel = component(
  { tag: "TabPanel", inside: "Tabs" },
  (props: { readonly value: string; readonly children: string }) =>
    Effect.gen(function* () {
      const tabs = yield* TabsContext
      return Show({
        when: () => tabs.selected() === props.value,
        children: h.div({ role: "tabpanel" }, props.children),
      })
    }),
)

const Tabs = component(
  { tag: "Tabs" },
  (props: { readonly children: Members<"Tabs", string, never, TabsContext> }) =>
    Effect.gen(function* () {
      const handle = yield* useMachine(selection)
      return h.div(
        members(
          "Tabs",
          props.children,
          Context.make(TabsContext, {
            selected: handle.value,
            select: (value) => handle.send.Select({ value }),
          }),
        ),
      )
    }),
)

it.effect("members read their parent's machine state", () =>
  Effect.gen(function* () {
    const values = signal<ReadonlyArray<string>>(["a", "b"])
    const tabs = Tabs({
      children: [
        TabList({
          children: For({ each: values, children: (value) => Tab({ value }) }),
        }),
        TabPanel({ value: "a", children: "A" }),
        TabPanel({ value: "b", children: "B" }),
      ],
    })
    const types: [
      Equals<
        ReturnType<typeof TabList>,
        View<Inside<"Tabs", "TabList">, never, TabsContext | Scope.Scope>
      >,
      Equals<typeof tabs, View<"Tabs", never, Scope.Scope>>,
    ] = [true, true]
    void types
    const Lonely = component(
      { tag: "Tabs" },
      (props: { readonly children: Members<"Tabs", "TabList"> }) =>
        h.div(members("Tabs", props.children)),
    )
    // @ts-expect-error a parent that does not provide `TabsContext` refuses the list
    Lonely({ children: TabList({ children: Tab({ value: "a" }) }) })

    const container = document.createElement("div")
    yield* render(tabs, container)
    const selected = () =>
      [...container.querySelectorAll('[role="tab"]')].map((tab) =>
        tab.getAttribute("aria-selected"),
      )
    const panel = () =>
      container.querySelector('[role="tabpanel"]')!.textContent
    expect(selected()).toEqual(["true", "false"])
    expect(panel()).toBe("A")
    container.querySelectorAll<HTMLButtonElement>('[role="tab"]')[1]!.click()
    expect(selected()).toEqual(["false", "true"])
    expect(panel()).toBe("B")
    // A tab added later reads the same state.
    values.set(["a", "b", "c"])
    expect(selected()).toEqual(["false", "true", "false"])
  }).pipe(Effect.scoped),
)

it.effect("JSX: a provider's members, given as expressions, read it", () =>
  Effect.gen(function* () {
    const container = document.createElement("div")
    yield* render(
      <section>
        <AvatarGroup px={() => 20}>
          {Avatar({ name: "Ada" })}
          {Avatar({ name: "Bo" })}
        </AvatarGroup>
        <Tabs>
          {TabList({ children: [Tab({ value: "a" }), Tab({ value: "b" })] })}
          {TabPanel({ value: "b", children: "B" })}
        </Tabs>
      </section>,
      container,
    )
    expect(sizes(container)).toEqual(["Ada:20", "Bo:20"])
    expect(container.querySelector('[role="tabpanel"]')).toBe(null)
    container.querySelectorAll<HTMLButtonElement>('[role="tab"]')[1]!.click()
    expect(container.querySelector('[role="tabpanel"]')!.textContent).toBe("B")
  }).pipe(Effect.scoped),
)
