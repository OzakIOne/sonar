const normalizePath = (value) => String(value).replaceAll("\\", "/");

const pathMatches = (filename, pattern) => {
  const normalizedFilename = normalizePath(filename);
  const normalizedPattern = normalizePath(pattern);
  if (normalizedFilename.includes(normalizedPattern)) return true;

  const segments = normalizedPattern.split(/[*\\/]+/u).filter(Boolean);
  let offset = 0;
  for (const segment of segments) {
    const next = normalizedFilename.indexOf(segment, offset);
    if (next === -1) return false;
    offset = next + segment.length;
  }
  return true;
};

const inScope = (context, optionName, defaults) => {
  const options = context.options?.[0] ?? {};
  const filename = normalizePath(context.getFilename());
  const include = options[optionName] ?? options.paths ?? defaults;
  const exclude = options.excludePaths ?? [];
  if (exclude.some((pattern) => pathMatches(filename, pattern))) return false;
  return include.some((pattern) => pathMatches(filename, pattern));
};

const memberName = (node) => {
  if (node.computed) return undefined;
  return node.property?.type === "Identifier" ? node.property.name : undefined;
};

const isIdentifier = (node, name) => node?.type === "Identifier" && node.name === name;

const isEscapeHatchType = (node) =>
  node?.type === "TSAnyKeyword" || node?.type === "TSNeverKeyword";

const typeArguments = (node) => node.typeArguments?.params ?? [];

const unwrapAnnotation = (node) => (node?.type === "TSTypeAnnotation" ? node.typeAnnotation : node);

const optionsSchema = [
  {
    type: "object",
    properties: {
      paths: { type: "array", items: { type: "string" } },
      excludePaths: { type: "array", items: { type: "string" } },
    },
    additionalProperties: false,
  },
];

const plugin = {
  meta: { name: "anti-slop" },
  rules: {
    "no-any-dictionary": {
      meta: { schema: optionsSchema },
      create(context) {
        const report = (node) =>
          context.report({
            node,
            message:
              "Do not type a dictionary with any; decode it with a Schema or use unknown at the boundary.",
          });
        return {
          TSIndexSignature(node) {
            if (!inScope(context, "paths", ["/src/"])) return;
            if (unwrapAnnotation(node.typeAnnotation)?.type !== "TSAnyKeyword") return;
            report(node);
          },
          TSTypeReference(node) {
            if (!inScope(context, "paths", ["/src/"])) return;
            if (!isIdentifier(node.typeName, "Record")) return;
            if (!typeArguments(node).some((argument) => argument?.type === "TSAnyKeyword")) return;
            report(node);
          },
        };
      },
    },

    "no-double-assertion": {
      meta: { schema: optionsSchema },
      create(context) {
        return {
          TSAsExpression(node) {
            if (!inScope(context, "paths", ["/src/"])) return;
            const chained = node.expression?.type === "TSAsExpression";
            if (!chained && !isEscapeHatchType(node.typeAnnotation)) return;
            context.report({
              node,
              message:
                "Do not cast through any or never, and do not chain two casts; decode the value with a Schema at the boundary.",
            });
          },
        };
      },
    },

    "no-reflection": {
      meta: { schema: optionsSchema },
      create(context) {
        return {
          MemberExpression(node) {
            if (!inScope(context, "paths", ["/src/"])) return;
            if (!isIdentifier(node.object, "Reflect")) return;
            context.report({
              node,
              message:
                "Do not reach into Reflect; name the operation you need or type it explicitly.",
            });
          },
        };
      },
    },

    "no-module-mock": {
      meta: { schema: optionsSchema },
      create(context) {
        return {
          CallExpression(node) {
            if (!inScope(context, "paths", ["/src/"])) return;
            if (node.callee?.type !== "MemberExpression") return;
            if (
              !isIdentifier(node.callee.object, "vi") &&
              !isIdentifier(node.callee.object, "jest")
            ) {
              return;
            }
            const method = memberName(node.callee);
            if (method !== "mock" && method !== "doMock") return;
            context.report({
              node,
              message:
                "Do not mock a module; inject the dependency or test the real implementation.",
            });
          },
        };
      },
    },

    "no-service-constructor": {
      meta: { schema: optionsSchema },
      create(context) {
        const serviceName = /(?:Service|Repository|Database|Store|Host|Toasts)$/u;
        return {
          NewExpression(node) {
            if (!inScope(context, "paths", ["/src/"])) return;
            if (node.callee?.type !== "Identifier") return;
            if (!serviceName.test(node.callee.name)) return;
            context.report({
              node,
              message:
                "Resolve this Effect service through Context and a Layer; do not construct it with new outside a layer module.",
            });
          },
        };
      },
    },
  },
};

export default plugin;
