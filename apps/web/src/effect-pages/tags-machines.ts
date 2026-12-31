import { Effect, Option, Schema } from "effect";
import { Event, Machine, State } from "sigil/machine";
import { Query } from "sigil/query";
import { api } from "../lib/client.ts";
import { plural } from "../lib/format.ts";
import { t } from "../lib/locale.ts";
import { ApiFailure, decodeInto, fetchFailure, sonarKeys } from "./queries.ts";
import { Facet as FacetSchema, FacetName, Tag as TagSchema } from "./schemas.ts";

export type FacetNameValue = typeof FacetName.Type;
export type Tag = typeof TagSchema.Type;

const tagsPageSize = 100;

export const facetOf = (value: string): FacetNameValue =>
  Option.getOrElse(Schema.decodeUnknownOption(FacetName)(value), () => "genre");

const errorText = (error: ApiFailure): string => {
  if (error.code === "slug_conflict" || error.code === "alias_conflict") {
    return t("taxonomy.error.conflict");
  }
  if (error.code === "parent_cycle") return t("taxonomy.error.cycle");
  return t("taxonomy.error.generic");
};

export const runTagRequest = <Value, Success, Failure>(options: {
  readonly run: () => Promise<Value>;
  readonly onSuccess: (value: Value) => Success;
  readonly onFailure: (message: string) => Failure;
}): Effect.Effect<Success | Failure> =>
  fetchFailure(options.run).pipe(
    Effect.match({
      onSuccess: options.onSuccess,
      onFailure: (error) => options.onFailure(errorText(error)),
    }),
  );

const fetchTagsPage = (offset: number) =>
  fetchFailure(() => api.tags.list({ limit: tagsPageSize, offset, sort: "facet" })).pipe(
    Effect.flatMap((page) =>
      decodeInto(Schema.Array(TagSchema))(page.items).pipe(
        Effect.map((items) => ({ items, total: page.total })),
      ),
    ),
  );

export const ListFacetsQuery = Query.make({
  name: "tags/ListFacets",
  arg: Schema.Struct({}),
  lookup: () =>
    fetchFailure(() => api.tags.facets()).pipe(
      Effect.flatMap((list) => decodeInto(Schema.Array(FacetSchema))(list.items)),
      Effect.map((items) => ({ items })),
    ),
  keys: () => [sonarKeys("tags")],
  staleTime: 60_000,
});

const appendUniqueTags = (
  existing: ReadonlyArray<Tag>,
  incoming: ReadonlyArray<Tag>,
): ReadonlyArray<Tag> => {
  const seen = new Set(existing.map((tag) => tag.id));
  const merged = [...existing];
  for (const tag of incoming) {
    if (!seen.has(tag.id)) {
      seen.add(tag.id);
      merged.push(tag);
    }
  }
  return merged;
};

export const TagsDataState = State({
  Loading: {},
  Failed: { error: ApiFailure },
  Ready: { items: Schema.Array(TagSchema), total: Schema.Number },
  LoadingMore: { items: Schema.Array(TagSchema), total: Schema.Number },
});

export const TagsDataEvent = Event({
  Reload: {},
  LoadMore: {},
  $Loaded: { items: Schema.Array(TagSchema), total: Schema.Number },
  $Failed: { error: ApiFailure },
  $LoadedMore: { items: Schema.Array(TagSchema), total: Schema.Number },
  $FailedMore: {},
});

export const tagsDataMachine = Machine.make({
  name: "tags-data",
  state: TagsDataState,
  event: TagsDataEvent,
  initial: TagsDataState.Loading,
})
  .reenter(TagsDataState.Loading, TagsDataEvent.Reload, () => TagsDataState.Loading)
  .onAny(TagsDataEvent.Reload, () => TagsDataState.Loading)
  .on(TagsDataState.Loading, TagsDataEvent.$Loaded, ({ event }) =>
    TagsDataState.Ready({ items: event.items, total: event.total }),
  )
  .on(TagsDataState.Loading, TagsDataEvent.$Failed, ({ event }) =>
    TagsDataState.Failed({ error: event.error }),
  )
  .on(TagsDataState.Ready, TagsDataEvent.LoadMore, ({ state }) =>
    state.items.length < state.total
      ? TagsDataState.LoadingMore({ items: state.items, total: state.total })
      : state,
  )
  .on(TagsDataState.LoadingMore, TagsDataEvent.$LoadedMore, ({ state, event }) =>
    TagsDataState.Ready({
      items: appendUniqueTags(state.items, event.items),
      total: event.total,
    }),
  )
  .on(TagsDataState.LoadingMore, TagsDataEvent.$FailedMore, ({ state }) =>
    TagsDataState.Ready({ items: state.items, total: state.total }),
  )
  .task(TagsDataState.Loading, () =>
    fetchTagsPage(0).pipe(
      Effect.match({
        onSuccess: ({ items, total }) => TagsDataEvent.$Loaded({ items, total }),
        onFailure: (error) => TagsDataEvent.$Failed({ error }),
      }),
    ),
  )
  .task(TagsDataState.LoadingMore, ({ state }) =>
    fetchTagsPage(state.items.length).pipe(
      Effect.match({
        onSuccess: ({ items, total }) => TagsDataEvent.$LoadedMore({ items, total }),
        onFailure: () => TagsDataEvent.$FailedMore,
      }),
    ),
  );

export const tagRowMeta = (tag: Tag, tags: ReadonlyArray<Tag>): string => {
  const aliasPart =
    tag.aliases.length > 0
      ? plural({
          count: tag.aliases.length,
          one: "taxonomy.aliasCount.one",
          other: "taxonomy.aliasCount.other",
        })
      : undefined;
  const parentNames = tag.parents
    .map((parentId) => tags.find((candidate) => candidate.id === parentId)?.name)
    .filter((name): name is string => name !== undefined);
  const parentPart =
    parentNames.length > 0 ? t("taxonomy.partOf", { parents: parentNames.join(", ") }) : undefined;
  return [aliasPart, parentPart].filter((part) => part !== undefined).join(" · ");
};

export const defaultFacets: ReadonlyArray<FacetNameValue> = [
  "genre",
  "mood",
  "contexte",
  "energie",
  "langue",
  "epoque",
  "version",
  "bpm",
  "custom",
];

export const TagAction = Schema.Literals([
  "updateName",
  "addAlias",
  "removeAlias",
  "addParent",
  "removeParent",
  "remove",
]);

export const UpdateState = State({
  Idle: {},
  Busy: {
    action: TagAction,
    tagId: Schema.String,
    name: Schema.String,
    color: Schema.NullOr(Schema.String),
    alias: Schema.String,
    parents: Schema.Array(Schema.String),
  },
});

export const UpdateEvent = Event({
  Run: {
    action: TagAction,
    tagId: Schema.String,
    name: Schema.String,
    color: Schema.NullOr(Schema.String),
    alias: Schema.String,
    parents: Schema.Array(Schema.String),
  },
  $Done: {},
});

export const CreateState = State({
  Idle: {},
  Creating: { facet: FacetName, slug: Schema.String, name: Schema.String },
});

export const CreateEvent = Event({
  Submit: { facet: FacetName, slug: Schema.String, name: Schema.String },
  $Done: {},
});
