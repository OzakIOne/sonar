import { Effect, Exit, Layer, Option, Tracer } from "effect";
import { describe, expect, test } from "vitest";
import { Access, PolicyRequired, type SonarActor, SonarPolicy } from "./access.ts";

const recordingTracer = () => {
  let seq = 0;
  const spans: Array<{ readonly name: string; readonly attributes: ReadonlyMap<string, unknown> }> =
    [];
  const tracer = Tracer.make({
    span: (options) => {
      seq += 1;
      const attributes = new Map<string, unknown>();
      const traceId = Option.isSome(options.parent)
        ? options.parent.value.traceId
        : seq.toString(16).padStart(32, "0");
      return {
        _tag: "Span",
        name: options.name,
        spanId: `span-${seq}`,
        traceId,
        parent: options.parent,
        annotations: options.annotations,
        status: { _tag: "Started", startTime: options.startTime },
        attributes,
        links: options.links,
        sampled: true,
        kind: options.kind,
        end: () => {
          spans.push({ name: options.name, attributes: new Map(attributes) });
        },
        attribute: (key, value) => {
          attributes.set(key, value);
        },
        event: () => undefined,
        addLinks: () => undefined,
      };
    },
  });
  return { spans, layer: Layer.succeed(Tracer.Tracer, tracer) };
};

const ownerWithCsrf: SonarActor = {
  kind: "user",
  userId: "u-owner",
  username: "owner",
  role: "owner",
  csrfVerified: true,
};

const memberWithCsrf: SonarActor = {
  kind: "user",
  userId: "u-member",
  username: "lea",
  role: "member",
  csrfVerified: true,
};

const memberWithoutCsrf: SonarActor = {
  kind: "user",
  userId: "u-member",
  username: "lea",
  role: "member",
  csrfVerified: false,
};

describe("@slayers/policy Access and SonarPolicy", () => {
  test("enforces roles across owner, member, api-token, federation and anonymous actors", async () => {
    const run = <E>(
      policy: Effect.Effect<void, E, typeof Access.CurrentActor.Identifier>,
      actor: SonarActor,
    ) => Effect.runPromiseExit(policy.pipe(Access.provide(actor)));

    expect(Exit.isSuccess(await run(SonarPolicy.authenticatedUser, memberWithoutCsrf))).toBe(true);
    expect(Exit.isFailure(await run(SonarPolicy.authenticatedUser, { kind: "anonymous" }))).toBe(
      true,
    );
    expect(
      Exit.isFailure(
        await run(SonarPolicy.authenticatedUser, { kind: "federation", grantValid: true }),
      ),
    ).toBe(true);

    expect(Exit.isSuccess(await run(SonarPolicy.ownerRead, ownerWithCsrf))).toBe(true);
    expect(Exit.isFailure(await run(SonarPolicy.ownerRead, memberWithCsrf))).toBe(true);

    expect(Exit.isSuccess(await run(SonarPolicy.userMutation, memberWithCsrf))).toBe(true);
    expect(Exit.isFailure(await run(SonarPolicy.userMutation, memberWithoutCsrf))).toBe(true);

    expect(Exit.isSuccess(await run(SonarPolicy.ownerMutation, ownerWithCsrf))).toBe(true);
    expect(Exit.isSuccess(await run(SonarPolicy.ownerMutation, { kind: "api-token" }))).toBe(true);
    expect(Exit.isFailure(await run(SonarPolicy.ownerMutation, memberWithCsrf))).toBe(true);

    expect(
      Exit.isSuccess(
        await run(SonarPolicy.federationRead, { kind: "federation", grantValid: true }),
      ),
    ).toBe(true);
    expect(
      Exit.isFailure(
        await run(SonarPolicy.federationRead, { kind: "federation", grantValid: false }),
      ),
    ).toBe(true);
    expect(Exit.isFailure(await run(SonarPolicy.federationRead, ownerWithCsrf))).toBe(true);

    expect(Exit.isSuccess(await run(SonarPolicy.ownAccount("u-member"), memberWithCsrf))).toBe(
      true,
    );
    expect(Exit.isFailure(await run(SonarPolicy.ownAccount("u-owner"), memberWithCsrf))).toBe(true);
  });

  test("records Policy.<name> spans with allow and deny decisions", async () => {
    const tracer = recordingTracer();
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* SonarPolicy.ownerRead.pipe(Access.provide(ownerWithCsrf));
        yield* SonarPolicy.ownerRead.pipe(Access.provide(memberWithCsrf), Effect.ignore);
      }).pipe(Effect.provide(tracer.layer)),
    );

    const policySpans = tracer.spans.filter((span) => span.name === "Policy.owner.read");
    expect(policySpans).toHaveLength(2);
    expect(policySpans[0]?.attributes.get("policy.decision")).toBe("allow");
    expect(policySpans[1]?.attributes.get("policy.decision")).toBe("deny");
  });

  test("withPolicy unlocks PolicyRequired only when the policy allows", async () => {
    let executed = false;
    const guarded = Effect.gen(function* () {
      yield* PolicyRequired;
      executed = true;
      return "ok";
    });

    const denied = await Effect.runPromiseExit(
      guarded.pipe(Access.withPolicy(SonarPolicy.ownerMutation), Access.provide(memberWithCsrf)),
    );
    expect(Exit.isFailure(denied)).toBe(true);
    expect(executed).toBe(false);

    const allowed = await Effect.runPromise(
      guarded.pipe(Access.withPolicy(SonarPolicy.ownerMutation), Access.provide(ownerWithCsrf)),
    );
    expect(allowed).toBe("ok");
    expect(executed).toBe(true);
  });
});
