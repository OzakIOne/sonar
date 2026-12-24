import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig } from "../auth/server-config.ts";
import { changeAnnotation, readAnnotation } from "../repositories/annotations.ts";
import { requireReader, requireWriter } from "./access-guards.ts";
import { httpError } from "./problem.ts";
import { readJsonOrNull } from "./request.ts";
import { respond } from "./respond.ts";

const AnnotationChange = Schema.Struct({
  favorite: Schema.optionalKey(Schema.Boolean),
  rating: Schema.optionalKey(
    Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 }))),
  ),
}).check(
  Schema.makeFilter((change) => change.favorite !== undefined || change.rating !== undefined),
);

const unknownItem = httpError({ status: 404, code: "not_found", detail: "Unknown item" });

const annotationPath = HttpRouter.schemaPathParams(
  Schema.Struct({
    targetType: Schema.Literals(["track", "album", "artist"]),
    targetId: Schema.String,
  }),
).pipe(Effect.mapError(() => unknownItem));

const readAnnotationRoute = HttpRouter.add(
  "GET",
  "/api/v1/annotations/:targetType/:targetId",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireReader(request, config);
      const path = yield* annotationPath;
      const annotation = yield* readAnnotation({ userId: session.user.id, ...path });
      if (annotation === null) return yield* Effect.fail(unknownItem);
      return yield* HttpServerResponse.json(annotation);
    }),
  ),
);

const changeAnnotationRoute = HttpRouter.add(
  "PATCH",
  "/api/v1/annotations/:targetType/:targetId",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const session = yield* requireWriter(request, config);
      const path = yield* annotationPath;
      const change = yield* Schema.decodeUnknownEffect(AnnotationChange, {
        onExcessProperty: "error",
      })(yield* readJsonOrNull(request)).pipe(
        Effect.mapError(() =>
          httpError({
            status: 422,
            code: "invalid_body",
            detail: "Send favorite, or a rating from 1 to 5, or null to clear the rating",
          }),
        ),
      );
      const annotation = yield* changeAnnotation({
        userId: session.user.id,
        ...path,
        favorite: change.favorite,
        rating: change.rating,
      });
      if (annotation === null) return yield* Effect.fail(unknownItem);
      return yield* HttpServerResponse.json(annotation);
    }),
  ),
);

export const annotationRoutes = Layer.mergeAll(readAnnotationRoute, changeAnnotationRoute);
