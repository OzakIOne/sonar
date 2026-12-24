import { Effect, Schema } from "effect";
import { escapeHtml } from "./escape-html.ts";
import { httpError } from "./problem.ts";

const METHODS = ["get", "head", "post", "put", "patch", "delete"] as const;

const Reference = Schema.Struct({ $ref: Schema.String });
const Security = Schema.Array(Schema.Record(Schema.String, Schema.Array(Schema.String)));
const Content = Schema.Record(
  Schema.String,
  Schema.Struct({ schema: Schema.optional(Schema.Json) }),
);
const Parameter = Schema.Struct({
  name: Schema.String,
  in: Schema.String,
  required: Schema.optional(Schema.Boolean),
  description: Schema.optional(Schema.String),
});
const Response = Schema.Struct({
  description: Schema.String,
  content: Schema.optional(Content),
});
const Operation = Schema.Struct({
  tags: Schema.Array(Schema.String),
  summary: Schema.String,
  description: Schema.optional(Schema.String),
  security: Schema.optional(Security),
  parameters: Schema.optional(Schema.Array(Schema.Union([Reference, Parameter]))),
  requestBody: Schema.optional(Schema.Struct({ content: Content })),
  responses: Schema.Record(Schema.String, Schema.Union([Reference, Response])),
});
const PathItem = Schema.Struct({
  get: Schema.optional(Operation),
  head: Schema.optional(Operation),
  post: Schema.optional(Operation),
  put: Schema.optional(Operation),
  patch: Schema.optional(Operation),
  delete: Schema.optional(Operation),
});
const ApiContract = Schema.Struct({
  info: Schema.Struct({
    title: Schema.String,
    version: Schema.String,
    description: Schema.String,
  }),
  security: Security,
  tags: Schema.Array(Schema.Struct({ name: Schema.String, description: Schema.String })),
  paths: Schema.Record(Schema.String, PathItem),
  components: Schema.Struct({
    parameters: Schema.Record(Schema.String, Parameter),
    responses: Schema.Record(Schema.String, Response),
    schemas: Schema.Record(Schema.String, Schema.Json),
  }),
});

type Contract = typeof ApiContract.Type;
type OperationValue = typeof Operation.Type;

interface Entry {
  readonly method: string;
  readonly path: string;
  readonly operation: OperationValue;
}

const isReference = Schema.is(Reference);
const refName = (reference: string): string => reference.slice(reference.lastIndexOf("/") + 1);
const paragraph = (text: string | undefined): string =>
  text === undefined ? "" : `<p>${escapeHtml(text)}</p>`;

const schemaMarkup = (schema: Schema.Json | undefined): string => {
  if (schema === undefined) return "";
  if (isReference(schema)) {
    const name = escapeHtml(refName(schema.$ref));
    return `<a href="#schema-${name}">${name}</a>`;
  }
  return `<code>${escapeHtml(JSON.stringify(schema))}</code>`;
};

const contentMarkup = (content: typeof Content.Type | undefined): string =>
  Object.entries(content ?? {})
    .map(([type, media]) => `<code>${escapeHtml(type)}</code> ${schemaMarkup(media.schema)}`)
    .join(", ");

const accessText = (security: typeof Security.Type): string => {
  if (security.length === 0) return "Public";
  const scope = security.flatMap((entry) => entry["personalToken"] ?? [])[0];
  if (scope !== undefined) return `Personal token: ${scope}`;
  if (security.some((entry) => "federationToken" in entry)) return "Linked server token";
  return "Web session only";
};

const parametersMarkup = (input: {
  readonly contract: Contract;
  readonly operation: OperationValue;
}): string => {
  const rows = (input.operation.parameters ?? []).flatMap((entry) => {
    const parameter = isReference(entry)
      ? input.contract.components.parameters[refName(entry.$ref)]
      : entry;
    if (parameter === undefined) return [];
    const required = parameter.required === true ? "required" : "optional";
    return [
      `<tr><td><code>${escapeHtml(parameter.name)}</code></td><td>${escapeHtml(parameter.in)}, ${required}</td><td>${escapeHtml(parameter.description ?? "")}</td></tr>`,
    ];
  });
  return rows.length === 0 ? "" : `<h4>Parameters</h4><table>${rows.join("")}</table>`;
};

const responsesMarkup = (input: {
  readonly contract: Contract;
  readonly operation: OperationValue;
}): string => {
  const rows = Object.entries(input.operation.responses).flatMap(([status, entry]) => {
    const response = isReference(entry)
      ? input.contract.components.responses[refName(entry.$ref)]
      : entry;
    if (response === undefined) return [];
    return [
      `<tr><td>${escapeHtml(status)}</td><td>${escapeHtml(response.description)}</td><td>${contentMarkup(response.content)}</td></tr>`,
    ];
  });
  return `<h4>Responses</h4><table>${rows.join("")}</table>`;
};

const operationMarkup = (input: { readonly contract: Contract; readonly entry: Entry }): string => {
  const { contract, entry } = input;
  const { operation } = entry;
  const body =
    operation.requestBody === undefined
      ? ""
      : `<h4>Body</h4><p>${contentMarkup(operation.requestBody.content)}</p>`;
  return `<details><summary><b>${entry.method}</b> <code>${escapeHtml(entry.path)}</code> <span>${escapeHtml(operation.summary)}</span> <i>${escapeHtml(accessText(operation.security ?? contract.security))}</i></summary>${paragraph(operation.description)}${parametersMarkup({ contract, operation })}${body}${responsesMarkup({ contract, operation })}</details>`;
};

const style = `:root{color-scheme:light dark}
body{font:16px/1.5 system-ui,sans-serif;max-width:70rem;margin:0 auto;padding:1.5rem}
code,pre{font-family:ui-monospace,monospace;font-size:.875em;overflow-wrap:anywhere}
pre{overflow-x:auto;padding:1rem;border:1px solid #8886;border-radius:.5rem}
nav{display:flex;flex-wrap:wrap;gap:.25rem 1rem}
details{border-top:1px solid #8884;padding:.5rem 0}
summary{cursor:pointer}
summary i{font-size:.8em;opacity:.8}
table{border-collapse:collapse;width:100%}
td{border-top:1px solid #8884;padding:.35rem .75rem .35rem 0;vertical-align:top}`;

const example = `curl -H "Authorization: Bearer $SONAR_TOKEN" \\
  "https://sonar.example/api/v1/tracks?limit=50&sort=-addedAt"`;

const pageMarkup = (contract: Contract): string => {
  const entries = Object.entries(contract.paths).flatMap(([path, item]) =>
    METHODS.flatMap((method): ReadonlyArray<Entry> => {
      const operation = item[method];
      return operation === undefined ? [] : [{ method: method.toUpperCase(), path, operation }];
    }),
  );
  const sections = contract.tags.map((tag) => {
    const operations = entries
      .filter((entry) => entry.operation.tags[0] === tag.name)
      .map((entry) => operationMarkup({ contract, entry }))
      .join("\n");
    const name = escapeHtml(tag.name);
    return `<section id="${name}"><h2>${name}</h2>${paragraph(tag.description)}${operations}</section>`;
  });
  const schemas = Object.entries(contract.components.schemas).map(
    ([name, schema]) =>
      `<details id="schema-${escapeHtml(name)}"><summary><code>${escapeHtml(name)}</code></summary><pre>${escapeHtml(JSON.stringify(schema, null, 2))}</pre></details>`,
  );
  const links = [...contract.tags.map((tag) => tag.name), "Schemas"]
    .map((name) => `<a href="#${escapeHtml(name)}">${escapeHtml(name)}</a>`)
    .join("");
  const title = `${escapeHtml(contract.info.title)} ${escapeHtml(contract.info.version)}`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>${style}</style>
</head>
<body>
<h1>${title}</h1>
${paragraph(contract.info.description)}
<h2>Start</h2>
<p>Create a personal token in Settings, Account, API tokens, then send it as a bearer token. A <code>read</code> token reads, a <code>write</code> token also changes the library data, a <code>full</code> token does everything its account can do. The <code>SONAR_API_TOKEN</code> server key acts as the owner account wherever a personal token is accepted. No CSRF header is needed with a token.</p>
<pre>${escapeHtml(example)}</pre>
<p>Machine-readable contract: <a href="/openapi.json">/openapi.json</a>.</p>
<nav>${links}</nav>
${sections.join("\n")}
<section id="Schemas"><h2>Schemas</h2>${schemas.join("\n")}</section>
</body>
</html>
`;
};

export const renderApiDocs = (document: Schema.Json) =>
  Schema.decodeUnknownEffect(ApiContract)(document).pipe(
    Effect.map(pageMarkup),
    Effect.mapError(() =>
      httpError({
        status: 500,
        code: "internal_error",
        detail: "Cannot render the frozen contract",
      }),
    ),
  );
