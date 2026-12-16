import { it } from "@effect/vitest"
import { Context, Data, Effect, Scope } from "effect"
import { expect } from "vitest"
import { h, render } from "sigil/dom"
import {
  component,
  For,
  type Inside,
  type Members,
  members,
  provideService,
  recover,
  Show,
  type View,
} from "sigil/render"
// test driver: these tests exercise the renderer, fed by a plain signal
import { signal } from "../src/signal/core.ts"

type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false

const Avatar = component(
  { tag: "Avatar", inside: "AvatarGroup" },
  (props: { readonly name: string }) => h.span({ class: "avatar" }, props.name),
)

const AvatarGroup = component(
  { tag: "AvatarGroup" },
  (props: { readonly children: Members<"AvatarGroup"> }) =>
    h.div({ class: "group" }, members("AvatarGroup", props.children)),
)

const html = (container: HTMLElement) =>
  container.innerHTML.replace(/<!--.*?-->/g, "")

it.effect("a compound component renders its members in its markup", () =>
  Effect.gen(function* () {
    const group = AvatarGroup({
      children: [Avatar({ name: "Ada" }), Avatar({ name: "Bo" })],
    })
    const tags: [
      Equals<typeof group, View<"AvatarGroup", never, Scope.Scope>>,
      Equals<
        ReturnType<typeof Avatar>,
        View<Inside<"AvatarGroup", "Avatar">, never, never>
      >,
    ] = [true, true]
    void tags
    const container = document.createElement("div")
    yield* render(h.main(group), container)
    expect(html(container)).toBe(
      '<main><div class="group"><span class="avatar">Ada</span><span class="avatar">Bo</span></div></main>',
    )
  }).pipe(Effect.scoped),
)

it("a member fits only inside its parent; the parent holds only members", () => {
  // @ts-expect-error a `div` cannot hold an `Avatar`
  h.div(Avatar({ name: "Ada" }))
  // @ts-expect-error an `AvatarGroup` holds only its members
  AvatarGroup({ children: h.div("x") })
  // @ts-expect-error text is not a member either
  AvatarGroup({ children: "Ada" })
  // A component that returns a member is a member, through lists and accessors.
  const Wrapped = component(() => [() => Avatar({ name: "Ada" })])
  // @ts-expect-error still a member of `AvatarGroup`
  h.div(Wrapped())
  AvatarGroup({ children: Wrapped() })
})

it.effect("members through For, Show and accessors update in place", () =>
  Effect.gen(function* () {
    const names = signal<ReadonlyArray<string>>(["Ada"])
    const more = signal(false)
    const rows = For({
      each: names,
      children: (name) => Avatar({ name }),
    })
    const rowsTag: Equals<
      typeof rows,
      View<Inside<"AvatarGroup", "Avatar">>
    > = true
    void rowsTag
    // @ts-expect-error a list of members is still members
    h.div(rows)
    const container = document.createElement("div")
    yield* render(
      AvatarGroup({
        children: [
          rows,
          Show({
            when: more,
            children: Avatar({ name: "more" }),
            fallback: Avatar({ name: "none" }),
          }),
          () => (names().length > 1 ? Avatar({ name: "many" }) : null),
        ],
      }),
      container,
    )
    expect(container.textContent).toBe("Adanone")
    names.set(["Ada", "Bo"])
    more.set(true)
    expect(container.textContent).toBe("AdaBomoremany")
    expect(container.querySelectorAll(".group > .avatar")).toHaveLength(4)
  }).pipe(Effect.scoped),
)

class Missing extends Data.TaggedError("Missing")<{
  readonly who: string
}> {}

const LoadedAvatar = component(
  { tag: "Avatar", inside: "AvatarGroup" },
  (props: { readonly name: string }) =>
    props.name === "Ada"
      ? Effect.succeed(h.span(props.name))
      : Effect.fail(new Missing({ who: props.name })),
)

it.effect("a member that can fail is placed through recover", () =>
  Effect.gen(function* () {
    // @ts-expect-error its typed error must be handled before the group takes it
    AvatarGroup({ children: LoadedAvatar({ name: "Bo" }) })
    const notAMember = recover(LoadedAvatar({ name: "Bo" }), () => h.p("?"))
    // @ts-expect-error a fallback that is not a member does not fit either
    AvatarGroup({ children: notAMember })
    const container = document.createElement("div")
    yield* render(
      AvatarGroup({
        children: [
          recover(LoadedAvatar({ name: "Ada" }), () => Avatar({ name: "?" })),
          recover(LoadedAvatar({ name: "Bo" }), (error) =>
            Avatar({ name: `no ${error.who}` }),
          ),
        ],
      }),
      container,
    )
    expect(container.textContent).toBe("Adano Bo")
  }).pipe(Effect.scoped),
)

class Initials extends Context.Service<
  Initials,
  { readonly of: (name: string) => string }
>()("test/Initials") {}

const InitialsAvatar = component(
  { tag: "Avatar", inside: "AvatarGroup" },
  (props: { readonly name: string }) =>
    Effect.gen(function* () {
      const initials = yield* Initials
      return h.span(initials.of(props.name))
    }),
)

it.effect(
  "a member that needs a service is placed through provideService",
  () =>
    Effect.gen(function* () {
      // @ts-expect-error the group lets its members need no service
      AvatarGroup({ children: InitialsAvatar({ name: "Ada Lovelace" }) })
      const provided = provideService(
        InitialsAvatar({ name: "Ada Lovelace" }),
        Initials,
        {
          of: (name) =>
            name
              .split(" ")
              .map((word) => word[0])
              .join(""),
        },
      )
      const tag: Equals<
        typeof provided,
        View<Inside<"AvatarGroup", "Avatar">, never, Scope.Scope>
      > = true
      void tag
      const container = document.createElement("div")
      yield* render(AvatarGroup({ children: provided }), container)
      expect(container.textContent).toBe("AL")
    }).pipe(Effect.scoped),
)

it("a parent narrows which members it holds by name", () => {
  const Tab = component(
    { tag: "Tab", inside: "TabList" },
    (props: { readonly label: string }) =>
      h.button({ role: "tab" }, props.label),
  )
  const TabList = component(
    { tag: "TabList", inside: "Tabs" },
    (props: { readonly children: Members<"TabList"> }) =>
      h.div({ role: "tablist" }, members("TabList", props.children)),
  )
  const TabPanel = component(
    { tag: "TabPanel", inside: "Tabs" },
    (props: { readonly children: string }) =>
      h.div({ role: "tabpanel" }, props.children),
  )
  const Tabs = component(
    { tag: "Tabs" },
    (props: {
      readonly list: Members<"Tabs", "TabList">
      readonly panels: Members<"Tabs", "TabPanel">
    }) => h.div(members("Tabs", props.list), members("Tabs", props.panels)),
  )
  const tabs = Tabs({
    list: TabList({ children: [Tab({ label: "a" }), Tab({ label: "b" })] }),
    panels: [TabPanel({ children: "A" }), TabPanel({ children: "B" })],
  })
  // @ts-expect-error a `TabPanel` is not a `TabList`
  Tabs({ list: TabPanel({ children: "A" }), panels: [] })
  // @ts-expect-error a `Tab` belongs in a `TabList`, not directly in `Tabs`
  Tabs({ list: Tab({ label: "a" }), panels: [] })
  // @ts-expect-error `members` places only the members of the parent it names
  members("Tabs", Tab({ label: "a" }))
  void tabs
})

it.effect("JSX places members given as expressions", () =>
  Effect.gen(function* () {
    const container = document.createElement("div")
    yield* render(
      <section>
        <AvatarGroup>
          {Avatar({ name: "Ada" })}
          {Avatar({ name: "Bo" })}
        </AvatarGroup>
      </section>,
      container,
    )
    expect(html(container)).toBe(
      '<section><div class="group"><span class="avatar">Ada</span><span class="avatar">Bo</span></div></section>',
    )
    const paragraph = <p>Ada</p>
    // @ts-expect-error a JSX element is not a member
    void (<AvatarGroup>{paragraph}</AvatarGroup>)
    // @ts-expect-error a member does not fit in a JSX element
    void (<div>{Avatar({ name: "Ada" })}</div>)
  }).pipe(Effect.scoped),
)
