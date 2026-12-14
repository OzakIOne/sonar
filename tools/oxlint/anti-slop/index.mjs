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

const equalityOperators = new Set(["===", "!==", "==", "!="]);

const isTypeofOperand = (node) => node?.type === "UnaryExpression" && node.operator === "typeof";

const isUndefinedLiteral = (node) => node?.type === "Literal" && node.value === "undefined";

const functionNodeTypes = [
  "ArrowFunctionExpression",
  "FunctionDeclaration",
  "FunctionExpression",
  "TSDeclareFunction",
  "TSFunctionType",
  "TSMethodSignature",
];

const runtimeFunctionTypes = new Set([
  "ArrowFunctionExpression",
  "FunctionDeclaration",
  "FunctionExpression",
]);

const isSchemaMember = (node) =>
  node?.type === "MemberExpression" && isIdentifier(node.object, "Schema");

const isSchemaCall = (node) =>
  node?.type === "CallExpression" &&
  (isSchemaMember(node.callee) ||
    (node.callee?.type === "CallExpression" && isSchemaMember(node.callee.callee)));

const isSchemaTypeArgument = (node) => {
  const instantiation = node.parent;
  if (instantiation?.type !== "TSTypeParameterInstantiation") return false;
  const reference = instantiation.parent;
  if (reference?.type !== "TSTypeReference") return false;
  return (
    reference.typeName?.type === "TSQualifiedName" &&
    isIdentifier(reference.typeName.left, "Schema")
  );
};

const someDescendant = (root, test) => {
  const pending = [root];
  while (pending.length > 0) {
    const current = pending.pop();
    if (test(current)) return true;
    for (const [key, value] of Object.entries(current)) {
      if (key === "parent") continue;
      const children = Array.isArray(value) ? value : [value];
      for (const child of children) {
        if (child !== null && typeof child === "object" && typeof child.type === "string") {
          pending.push(child);
        }
      }
    }
  }
  return false;
};

const unknownParameter = (node) => {
  const annotation = node.parent;
  if (annotation?.type !== "TSTypeAnnotation") return undefined;
  const binding = annotation.parent;
  if (binding?.type !== "Identifier") return undefined;
  const owner = binding.parent;
  if (!runtimeFunctionTypes.has(owner?.type) || !owner.params.includes(binding)) return undefined;
  return { name: binding.name, body: owner.body };
};

const isParameterDecodedBySchema = (node) => {
  const parameter = unknownParameter(node);
  if (parameter === undefined) return false;
  return someDescendant(
    parameter.body,
    (candidate) =>
      isSchemaCall(candidate) &&
      candidate.arguments.some((argument) => isIdentifier(argument, parameter.name)),
  );
};

const isCallbackArgument = (node) => {
  const parent = node.parent;
  if (parent?.type !== "CallExpression" && parent?.type !== "NewExpression") return false;
  return parent.arguments.includes(node);
};

const plugin = {
  meta: { name: "anti-slop" },
  rules: {
    "no-runtime-typeof": {
      meta: { schema: optionsSchema },
      create(context) {
        return {
          BinaryExpression(node) {
            if (!inScope(context, "paths", ["/src/"])) return;
            if (!equalityOperators.has(node.operator)) return;
            const typeofSide = [node.left, node.right].find(isTypeofOperand);
            if (typeofSide === undefined) return;
            const otherSide = typeofSide === node.left ? node.right : node.left;
            if (isUndefinedLiteral(otherSide)) return;
            context.report({
              node,
              message:
                "Do not branch on a runtime typeof; decode the value with a Schema at its boundary, or use a Predicate from effect, and trust the type inside.",
            });
          },
        };
      },
    },

    "no-unknown-annotation": {
      meta: { schema: optionsSchema },
      create(context) {
        return {
          TSUnknownKeyword(node) {
            if (!inScope(context, "paths", ["/src/"])) return;
            if (isSchemaTypeArgument(node) || isParameterDecodedBySchema(node)) return;
            context.report({
              node,
              message:
                "Do not annotate a value as unknown; give it its real type. Only a parameter the function decodes with Schema, or a Schema type argument, may stay unknown.",
            });
          },
        };
      },
    },

    "no-object-parameters": {
      meta: { schema: optionsSchema },
      create(context) {
        const check = (node) => {
          if (!inScope(context, "paths", ["/src/"])) return;
          if (node.params.length < 3) return;
          if (isCallbackArgument(node)) return;
          context.report({
            node,
            message:
              "Do not declare three or more positional parameters; take a single object so each argument is named at the call site.",
          });
        };
        return Object.fromEntries(functionNodeTypes.map((type) => [type, check]));
      },
    },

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
