import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Stream from "effect/Stream";

export const makeState = <Value>(initial: Value) => {
  const atom = Atom.make(initial).pipe(Atom.keepAlive);
  const registry = AtomRegistry.make();
  registry.mount(atom);
  return {
    get: (): Value => registry.get(atom),
    set: (value: Value): void => {
      registry.set(atom, value);
    },
    update: (f: (value: Value) => Value): void => {
      registry.update(atom, f);
    },
    changes: (): Stream.Stream<Value> => AtomRegistry.toStream(registry, atom),
  };
};
