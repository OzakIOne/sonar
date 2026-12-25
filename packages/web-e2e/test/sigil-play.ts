import { Effect } from "effect";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator as EffectLocator } from "effect/ui/testing";
import { Scene, SceneError, type SigilLocator } from "@sonar/web/testing";

export interface KeyDetails {
  readonly alt?: boolean | undefined;
  readonly ctrl?: boolean | undefined;
  readonly shift?: boolean | undefined;
  readonly meta?: boolean | undefined;
}

export interface PlayRoot {
  readonly all: (locator: EffectLocator.Locator) => ReadonlyArray<EffectLocator.Node>;
  readonly query: (locator: EffectLocator.Locator) => EffectLocator.Node | undefined;
  readonly get: (locator: EffectLocator.Locator) => EffectLocator.Node;
}

export interface SonarExpect {
  readonly toExist: () => Effect.Effect<void, SceneError>;
  readonly toBeAbsent: () => Effect.Effect<void, SceneError>;
  readonly toHaveText: (text: string | RegExp) => Effect.Effect<void, SceneError>;
  readonly toHaveAttribute: (
    name: string,
    value?: string | RegExp | false,
  ) => Effect.Effect<void, SceneError>;
  readonly toHaveAttributes: (attributes: {
    readonly [name: string]: string | RegExp | false;
  }) => Effect.Effect<void, SceneError>;
  readonly toHaveValue: (value: string | RegExp) => Effect.Effect<void, SceneError>;
  readonly toBeDisabled: (disabled?: boolean) => Effect.Effect<void, SceneError>;
  readonly toBeFocused: () => Effect.Effect<void, SceneError>;
  readonly toHaveAccessibleName: (name: string | RegExp) => Effect.Effect<void, SceneError>;
  readonly toHaveCount: (count: number) => Effect.Effect<void, SceneError>;
}

export interface SonarAppPlay {
  readonly root: PlayRoot;
  readonly click: (target: string | EffectLocator.Locator) => Effect.Effect<void, SceneError>;
  readonly type: (locator: EffectLocator.Locator, value: string) => Effect.Effect<void, SceneError>;
  readonly press: (key: string, details?: KeyDetails) => Effect.Effect<void, SceneError>;
  readonly keydown: (
    locator: EffectLocator.Locator,
    key: string,
    details?: KeyDetails,
  ) => Effect.Effect<void, SceneError>;
  readonly change: (
    locator: EffectLocator.Locator,
    value: string,
  ) => Effect.Effect<void, SceneError>;
  readonly submit: (locator: EffectLocator.Locator) => Effect.Effect<void, SceneError>;
  readonly focus: (locator: EffectLocator.Locator) => Effect.Effect<void, SceneError>;
  readonly blur: (locator: EffectLocator.Locator) => Effect.Effect<void, SceneError>;
  readonly expect: (locator: EffectLocator.Locator) => SonarExpect;
  readonly expectIgnored: () => Effect.Effect<void, SceneError>;
}

interface Snapshot {
  readonly root: EffectLocator.Node;
  readonly elements: Map<EffectLocator.Node, Element>;
}

const snapshotElement = (
  element: Element,
  elements: Map<EffectLocator.Node, Element>,
): EffectLocator.Node => {
  const children: Array<EffectLocator.Node> = [];
  for (const child of element.childNodes) {
    const converted = snapshotNode(child, elements);
    if (converted !== undefined) children.push(converted);
  }
  const attrs: Record<string, string | undefined> = {};
  for (const attribute of element.attributes) attrs[attribute.name] = attribute.value;
  const props: Record<string, unknown> = {};
  if (element instanceof HTMLInputElement) {
    props["value"] = element.value;
    props["checked"] = element.checked;
    props["disabled"] = element.disabled;
  } else if (element instanceof HTMLTextAreaElement) {
    props["value"] = element.value;
    props["disabled"] = element.disabled;
  } else if (element instanceof HTMLSelectElement) {
    props["value"] = element.value;
    props["disabled"] = element.disabled;
  } else if (element instanceof HTMLButtonElement) {
    props["disabled"] = element.disabled;
  } else if (element instanceof HTMLOptionElement) {
    props["selected"] = element.selected;
  }
  if (element instanceof HTMLDialogElement || element instanceof HTMLDetailsElement) {
    props["open"] = element.open;
  }
  const node: EffectLocator.Node = { tag: element.localName, attrs, props, children };
  elements.set(node, element);
  return node;
};

const snapshotNode = (
  node: Node,
  elements: Map<EffectLocator.Node, Element>,
): EffectLocator.Node | undefined => {
  if (node.nodeType === 3) return { text: node.textContent ?? "" };
  if (node instanceof Element) {
    if (locallyHidden(node)) return undefined;
    return snapshotElement(node, elements);
  }
  const children: Array<EffectLocator.Node> = [];
  for (const child of node.childNodes) {
    const converted = snapshotNode(child, elements);
    if (converted !== undefined) children.push(converted);
  }
  return children.length === 0 ? undefined : { children };
};

const snapshotDom = (root: ParentNode): Snapshot => {
  const elements = new Map<EffectLocator.Node, Element>();
  const node =
    root instanceof Element ? snapshotElement(root, elements) : snapshotNode(root, elements);
  return {
    root: node ?? { children: [] },
    elements,
  };
};

const locallyHidden = (element: Element): boolean => {
  if (element.hasAttribute("hidden")) return true;
  if (element instanceof HTMLInputElement && element.type === "hidden") return true;
  if (element instanceof HTMLDialogElement && !element.open) return true;
  const view = element.ownerDocument.defaultView;
  if (view !== null) {
    const style = view.getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden") return true;
  }
  return false;
};

const matchingElements = (root: ParentNode, locator: EffectLocator.Locator): Array<Element> => {
  const snapshot = snapshotDom(root);
  const matches: Array<Element> = [];
  for (const node of locator.all(snapshot.root)) {
    const element = snapshot.elements.get(node);
    if (element !== undefined) matches.push(element);
  }
  return matches;
};

const makeSigilLocator = (
  description: string,
  all: (root: ParentNode, options?: { readonly hidden?: boolean }) => ReadonlyArray<Element>,
): SigilLocator => ({
  description,
  all,
  in: (scope) =>
    makeSigilLocator(`${description} in ${scope.description}`, (root, options) => {
      const scopes = scope.all(root, options);
      return all(root, options).filter((element) =>
        scopes.some((container) => container !== element && container.contains(element)),
      );
    }),
});

const asSigilLocator = (locator: EffectLocator.Locator): SigilLocator =>
  makeSigilLocator(locator.description, (root) => matchingElements(root, locator));

const normalize = (text: string): string => text.replace(/\s+/g, " ").trim();

const matchesText = (match: string | RegExp, text: string): boolean =>
  typeof match === "string" ? normalize(text) === normalize(match) : match.test(normalize(text));

const chordOf = (key: string, details: KeyDetails | undefined): string => {
  const parts: Array<string> = [];
  if (details?.ctrl === true) parts.push("Control");
  if (details?.alt === true) parts.push("Alt");
  if (details?.shift === true) parts.push("Shift");
  if (details?.meta === true) parts.push("Meta");
  parts.push(key);
  return parts.join("+");
};

const isDisabled = (element: Element): boolean =>
  (element instanceof HTMLButtonElement ||
    element instanceof HTMLInputElement ||
    element instanceof HTMLSelectElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLFieldSetElement ||
    element instanceof HTMLOptGroupElement ||
    element instanceof HTMLOptionElement) &&
  element.disabled;

const valueOf = (element: Element): string | undefined => {
  if (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement
  ) {
    return element.value;
  }
  const value = element.getAttribute("value");
  return value ?? undefined;
};

const fail = (message: string): Effect.Effect<void, SceneError> =>
  Effect.fail(new SceneError({ message }));

const RUNNING_MACHINES: ReadonlyArray<string> = [
  "albums-data",
  "albums-ui",
  "artist-follow",
  "artists-data",
  "artists-ui",
  "blend-page",
  "blends-page",
  "collection-actions",
  "command-palette",
  "context-menu-overlay",
  "discover-acquire",
  "discover-discogs",
  "discover-search",
  "download-button",
  "family-account-row",
  "family-create-member",
  "favorite-button",
  "history-page",
  "imports-form",
  "library-tracks",
  "library-ui",
  "listening-stats-reset",
  "login-form",
  "navigation-guard",
  "offline-play",
  "offline-refresh",
  "offline-remove",
  "player-bar",
  "playlist-detail",
  "playlist-picker",
  "playlists-page",
  "plugin-detail",
  "plugin-slot",
  "query-page",
  "queue-page",
  "recap-export",
  "releases-request",
  "room-invitation",
  "room-page",
  "rooms-page",
  "rule-editor",
  "server-switcher",
  "settings-equalizer-profile-form",
  "settings-export-library",
  "settings-federation-copy",
  "settings-federation-grant-actions",
  "settings-federation-grant-form",
  "settings-federation-peer-actions",
  "settings-federation-peer-form",
  "settings-integrations",
  "settings-library-paths",
  "settings-notifications-toggle",
  "settings-scrobblers-connect",
  "settings-scrobblers-disconnect",
  "settings-scrobbling",
  "settings-scrobbling-retry",
  "settings-search",
  "settings-shortcuts-capture",
  "settings-sign-out",
  "settings-sleep-timer",
  "settings-subsonic",
  "settings-subsonic-copy",
  "share-button",
  "tag-editor",
  "tags-create",
  "tags-data",
  "tags-editor",
  "tags-update",
  "track-list",
  "weekly-mix-open",
  "weekly-mix-play",
];

export const makeSigilPlay = <R>(scene: Scene.Scene<R>): SonarAppPlay => {
  const locateOne = (locator: EffectLocator.Locator): Effect.Effect<Element, SceneError> =>
    Effect.suspend(() => {
      const matches = matchingElements(scene.root, locator);
      const first = matches[0];
      if (matches.length === 1 && first !== undefined) return Effect.succeed(first);
      return Effect.fail(
        new SceneError({
          message: `${locator.description} matched ${matches.length} elements, expected 1`,
        }),
      );
    });

  const settleLight = Effect.suspend(() =>
    scene.advance("0 millis", { running: RUNNING_MACHINES, until: "pending" }).pipe(Effect.asVoid),
  );

  const stepOn = (
    locator: EffectLocator.Locator,
    act: (element: Element) => void,
  ): Effect.Effect<void, SceneError> =>
    Effect.gen(function* () {
      yield* settleLight;
      const element = yield* locateOne(locator);
      yield* Effect.sync(() => act(element));
      yield* settleLight;
    });

  const check = (
    locator: EffectLocator.Locator,
    verify: (elements: ReadonlyArray<Element>) => string | undefined,
  ): Effect.Effect<void, SceneError> =>
    Effect.gen(function* () {
      yield* settleLight;
      const matches = matchingElements(scene.root, locator);
      const problem = verify(matches);
      if (problem !== undefined) return yield* fail(problem);
    });

  const checkOne = (
    locator: EffectLocator.Locator,
    verify: (element: Element) => string | undefined,
  ): Effect.Effect<void, SceneError> =>
    check(locator, (matches) => {
      if (matches.length !== 1) {
        return `${locator.description} matched ${matches.length} elements, expected 1`;
      }
      const element = matches[0];
      return element === undefined ? `${locator.description} matched no element` : verify(element);
    });

  const present = (locator: EffectLocator.Locator): Effect.Effect<void, SceneError> =>
    check(locator, (matches) =>
      matches.length > 0 ? undefined : `${locator.description} matched no element`,
    );

  const absent = (locator: EffectLocator.Locator): Effect.Effect<void, SceneError> =>
    check(locator, (matches) =>
      matches.length === 0
        ? undefined
        : `${locator.description} matched ${matches.length} elements, expected none`,
    );

  const root: PlayRoot = {
    all: (locator) => {
      const snapshot = snapshotDom(scene.root);
      return locator.all(snapshot.root);
    },
    query: (locator) => {
      const snapshot = snapshotDom(scene.root);
      return EffectLocator.query(snapshot.root, locator);
    },
    get: (locator) => {
      const snapshot = snapshotDom(scene.root);
      return EffectLocator.get(snapshot.root, locator);
    },
  };

  const expect = (locator: EffectLocator.Locator): SonarExpect => ({
    toExist: () => present(locator),
    toBeAbsent: () => absent(locator),
    toHaveText: (text) =>
      checkOne(locator, (element) => {
        const actual = element.textContent ?? "";
        return matchesText(text, actual)
          ? undefined
          : `${locator.description} has text ${JSON.stringify(normalize(actual))}`;
      }),
    toHaveAttribute: (name, value) =>
      checkOne(locator, (element) => {
        const actual = element.getAttribute(name);
        if (value === false) {
          return actual === null ? undefined : `${locator.description} still has ${name}`;
        }
        if (value === undefined) {
          return actual !== null ? undefined : `${locator.description} has no ${name}`;
        }
        if (actual === null) return `${locator.description} has no ${name}`;
        const matched = typeof value === "string" ? actual === value : value.test(actual);
        return matched ? undefined : `${locator.description} has ${name}=${JSON.stringify(actual)}`;
      }),
    toHaveAttributes: (attributes) =>
      checkOne(locator, (element) => {
        for (const [name, expected] of Object.entries(attributes)) {
          const actual = element.getAttribute(name);
          if (expected === false) {
            if (actual !== null) return `${locator.description} still has ${name}`;
            continue;
          }
          if (actual === null) return `${locator.description} has no ${name}`;
          const matched =
            typeof expected === "string" ? actual === expected : expected.test(actual);
          if (!matched) {
            return `${locator.description} has ${name}=${JSON.stringify(actual)}`;
          }
        }
        return undefined;
      }),
    toHaveValue: (expected) =>
      checkOne(locator, (element) => {
        const actual = valueOf(element);
        if (actual === undefined) return `${locator.description} has no value`;
        const matched = typeof expected === "string" ? actual === expected : expected.test(actual);
        return matched ? undefined : `${locator.description} has value ${JSON.stringify(actual)}`;
      }),
    toBeDisabled: (disabled = true) =>
      checkOne(locator, (element) =>
        isDisabled(element) === disabled
          ? undefined
          : `${locator.description} is ${disabled ? "enabled" : "disabled"}`,
      ),
    toBeFocused: () =>
      checkOne(locator, (element) =>
        document.activeElement === element ? undefined : `${locator.description} is not focused`,
      ),
    toHaveAccessibleName: (expected) =>
      checkOne(locator, (element) => {
        const actual = HtmlLocator.nameOf(scene.root, element);
        return matchesText(expected, actual)
          ? undefined
          : `${locator.description} has accessible name ${JSON.stringify(actual)}`;
      }),
    toHaveCount: (expected) =>
      check(locator, (matches) =>
        matches.length === expected
          ? undefined
          : `${locator.description} matched ${matches.length} elements, expected ${expected}`,
      ),
  });

  return {
    root,
    click: (target) => {
      const locator = typeof target === "string" ? EffectLocator.text(target) : target;
      return scene
        .click(asSigilLocator(locator), { running: RUNNING_MACHINES, until: "pending" })
        .pipe(Effect.asVoid);
    },
    type: (locator, value) =>
      stepOn(locator, (element) => {
        if (!(element instanceof HTMLElement))
          throw new Error(`${locator.description} cannot type`);
        element.focus();
        if (element instanceof HTMLSelectElement) {
          const option = Array.from(element.options).find(
            (candidate) =>
              candidate.value === value ||
              normalize(candidate.textContent ?? "") === normalize(value),
          );
          if (option === undefined)
            throw new Error(`${locator.description} has no option ${value}`);
          element.value = option.value;
        } else if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
          element.value = value;
        } else {
          throw new Error(`${locator.description} is not a field`);
        }
        element.dispatchEvent(
          new InputEvent("input", {
            bubbles: true,
            data: value,
            inputType: "insertText",
          }),
        );
      }),
    press: (key, details) =>
      scene
        .press(chordOf(key, details), undefined, {
          running: RUNNING_MACHINES,
          until: "pending",
        })
        .pipe(Effect.asVoid),
    keydown: (locator, key, details) =>
      scene
        .press(chordOf(key, details), asSigilLocator(locator), {
          running: RUNNING_MACHINES,
          until: "pending",
        })
        .pipe(Effect.asVoid),
    change: (locator, value) =>
      stepOn(locator, (element) => {
        if (element instanceof HTMLSelectElement) {
          const option = Array.from(element.options).find(
            (candidate) =>
              candidate.value === value ||
              normalize(candidate.textContent ?? "") === normalize(value),
          );
          if (option === undefined)
            throw new Error(`${locator.description} has no option ${value}`);
          element.value = option.value;
        } else if (element instanceof HTMLInputElement) {
          if (element.type === "checkbox" || element.type === "radio") {
            element.checked = value === "true";
          } else {
            element.value = value;
          }
        } else if (element instanceof HTMLTextAreaElement) {
          element.value = value;
        } else {
          throw new Error(`${locator.description} is not a field`);
        }
        element.dispatchEvent(new Event("input", { bubbles: true }));
        element.dispatchEvent(new Event("change", { bubbles: true }));
      }),
    submit: (locator) =>
      scene
        .press("Enter", asSigilLocator(locator), {
          running: RUNNING_MACHINES,
          until: "pending",
        })
        .pipe(Effect.asVoid),
    focus: (locator) =>
      stepOn(locator, (element) => {
        if (!(element instanceof HTMLElement))
          throw new Error(`${locator.description} cannot focus`);
        element.focus();
      }),
    blur: (locator) =>
      stepOn(locator, (element) => {
        if (!(element instanceof HTMLElement))
          throw new Error(`${locator.description} cannot blur`);
        element.blur();
      }),
    expect,
    expectIgnored: () => settleLight,
  };
};
