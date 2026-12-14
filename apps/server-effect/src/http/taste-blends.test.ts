import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { validateResponse } from "../../../../packages/conformance/src/contract.ts";
import {
  MISSING_TRACK,
  request,
  startSocialHarness,
  trackId,
  type Actor,
  type SocialHarness,
} from "./social-test-helpers.ts";
import { asStrictRecordArray, readJsonObject } from "./test-helpers.ts";

let harness: SocialHarness;

beforeEach(async () => {
  harness = await startSocialHarness();
});

afterEach(async () => {
  await harness.dispose();
});

const send = async (input: Request): Promise<Response> => {
  const response = await harness.handle(input);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  return response;
};

const letters = "ABCDEFGHIJ";
const track = (letter: string): string => trackId(letters.indexOf(letter));

const favorite = async (actor: Actor, ids: ReadonlyArray<string>) => {
  for (const id of ids) {
    const response = await harness.handle(
      request("PUT", `/api/v1/tracks/${id}/favorite`, { actor }),
    );
    expect(response.status).toBe(204);
  }
};

const invite = async (from: Actor, recipientUsername: string) => {
  const response = await send(
    request("POST", "/api/v1/taste-blends", { actor: from, body: { recipientUsername } }),
  );
  expect(response.status).toBe(201);
  const body = await readJsonObject(response);
  expect(validateResponse({ operationId: "inviteTasteBlend", status: 201, body }).kind).toBe(
    "valid",
  );
  return String(body["blendId"]);
};

const accept = (actor: Actor, blendId: string) =>
  send(request("PUT", `/api/v1/taste-blends/${blendId}/acceptance`, { actor }));

const result = (actor: Actor, blendId: string) =>
  send(request("GET", `/api/v1/taste-blends/${blendId}/result`, { actor }));

const readResult = async (actor: Actor, blendId: string) => {
  const response = await result(actor, blendId);
  expect(response.status).toBe(200);
  const body = await readJsonObject(response);
  expect(validateResponse({ operationId: "getTasteBlendResult", status: 200, body }).kind).toBe(
    "valid",
  );
  return body;
};

const expectNotFound = async (response: Response) => {
  expect(response.status).toBe(404);
  const problem = await readJsonObject(response);
  expect(problem).toMatchObject({ code: "not_found" });
  expect(
    validateResponse({
      operationId: "getTasteBlendResult",
      status: 404,
      body: problem,
      contentType: "application/problem+json",
    }).kind,
  ).toBe("valid");
};

const activeBlend = async (inviter: Actor, recipient: Actor, recipientUsername: string) => {
  const blendId = await invite(inviter, recipientUsername);
  expect((await accept(recipient, blendId)).status).toBe(204);
  return blendId;
};

const listBlends = async (actor: Actor) => {
  const response = await send(request("GET", "/api/v1/taste-blends", { actor }));
  expect(response.status).toBe(200);
  const body = await readJsonObject(response);
  expect(validateResponse({ operationId: "listMyTasteBlends", status: 200, body }).kind).toBe(
    "valid",
  );
  return asStrictRecordArray(body["items"]);
};

const lettersOf = (value: unknown): string =>
  (Array.isArray(value) ? value : [])
    .map((id) => letters[Number.parseInt(String(id).slice(-3), 16) - 0x500] ?? "?")
    .join(" ");

describe("P5 taste blend HTTP contract", () => {
  test("separate consents: a room grants nothing and only the bound recipient adds the second", async () => {
    await favorite(harness.host, ["A", "B", "C", "D", "E"].map(track));
    await favorite(harness.guest, ["A", "B", "C", "D", "E"].map(track));
    const room = await readJsonObject(
      await send(
        request("POST", "/api/v1/rooms", {
          actor: harness.host,
          body: { recipientUsername: "guest" },
        }),
      ),
    );
    await send(
      request("PUT", `/api/v1/room-invitations/${String(room["invitationId"])}/acceptance`, {
        actor: harness.guest,
      }),
    );
    expect(await listBlends(harness.guest)).toEqual([]);

    const blendId = await invite(harness.host, "guest");
    for (const actor of [harness.host, harness.guest, harness.third]) {
      await expectNotFound(await result(actor, blendId));
    }
    const preview = await send(
      request("GET", `/api/v1/taste-blends/${blendId}`, { actor: harness.guest }),
    );
    const previewBody = await readJsonObject(preview);
    expect(
      validateResponse({ operationId: "getTasteBlendInvitation", status: 200, body: previewBody })
        .kind,
    ).toBe("valid");
    expect(previewBody["inviter"]).toEqual({ id: harness.host.userId, displayName: "Hôte" });
    await expectNotFound(
      await send(request("GET", `/api/v1/taste-blends/${blendId}`, { actor: harness.third })),
    );
    await expectNotFound(await accept(harness.third, blendId));
    await expectNotFound(await accept(harness.host, blendId));
    const noCsrf = await send(
      request("PUT", `/api/v1/taste-blends/${blendId}/acceptance`, {
        actor: harness.guest,
        csrf: false,
      }),
    );
    expect(noCsrf.status).toBe(403);
    expect((await accept(harness.guest, blendId)).status).toBe(204);
    expect((await accept(harness.guest, blendId)).status).toBe(204);
    expect(await readResult(harness.guest, blendId)).toEqual({
      state: "ready",
      basis: "favorites",
      scorePercent: 100,
      trackIds: [track("A"), track("B")],
    });
    await expectNotFound(await result(harness.third, blendId));
    await expectNotFound(
      await send(request("GET", `/api/v1/taste-blends/${blendId}`, { actor: harness.guest })),
    );
    await expectNotFound(await result(harness.guest, "not-a-uuid"));
    expect((await send(request("GET", `/api/v1/taste-blends/${blendId}/result`))).status).toBe(401);
  });

  test("insufficient signal returns neither score nor tracks", async () => {
    await favorite(harness.host, ["A", "B", "C", "D"].map(track));
    await favorite(harness.guest, ["A", "B", "C", "D", "E"].map(track));
    const blendId = await activeBlend(harness.host, harness.guest, "guest");
    for (const actor of [harness.host, harness.guest]) {
      expect(await readResult(actor, blendId)).toEqual({
        state: "insufficient_signal",
        basis: "favorites",
      });
    }
    await favorite(harness.host, [MISSING_TRACK]);
    expect((await readResult(harness.host, blendId))["state"]).toBe("insufficient_signal");
  });

  test.each([
    { inviter: "A B C D E", recipient: "F G H I J", score: 0, selection: "A B F G" },
    { inviter: "A B C D E", recipient: "A B C D E", score: 100, selection: "A B" },
    { inviter: "A B C D E", recipient: "A C D F G H", score: 38, selection: "A B C E F G" },
  ])(
    "vector $inviter | $recipient gives $score % and $selection, in both directions",
    async (vector) => {
      await favorite(harness.host, vector.inviter.split(" ").map(track));
      await favorite(harness.guest, vector.recipient.split(" ").map(track));
      const forward = await activeBlend(harness.host, harness.guest, "guest");
      const backward = await activeBlend(harness.guest, harness.host, "host");
      for (const [actor, blendId] of [
        [harness.host, forward],
        [harness.guest, forward],
        [harness.guest, backward],
        [harness.host, backward],
      ] as const) {
        const body = await readResult(actor, blendId);
        expect(Object.keys(body).sort()).toEqual(["basis", "scorePercent", "state", "trackIds"]);
        expect(body["scorePercent"]).toBe(vector.score);
        expect(lettersOf(body["trackIds"])).toBe(vector.selection);
      }
    },
  );

  test("an unavailable extra favorite changes neither the denominator nor the selection", async () => {
    await favorite(harness.host, ["A", "B", "C", "D", "E"].map(track));
    await favorite(harness.guest, [...["A", "C", "D", "F", "G", "H"].map(track), MISSING_TRACK]);
    const blendId = await activeBlend(harness.host, harness.guest, "guest");
    const body = await readResult(harness.host, blendId);
    expect(body["scorePercent"]).toBe(38);
    expect(lettersOf(body["trackIds"])).toBe("A B C E F G");
    expect(JSON.stringify(body)).not.toContain(MISSING_TRACK);
  });

  test("each account recovers and revokes its consent from a fresh session", async () => {
    await favorite(harness.host, ["A", "B", "C", "D", "E"].map(track));
    await favorite(harness.guest, ["A", "B", "C", "D", "E"].map(track));
    const pending = await invite(harness.host, "guest");
    expect(await listBlends(await harness.login("host"))).toEqual([
      { kind: "pending_sent", blendId: pending, expiresAt: expect.any(String) },
    ]);
    expect(await listBlends(await harness.login("guest"))).toEqual([
      {
        kind: "pending_received",
        blendId: pending,
        inviter: { id: harness.host.userId, displayName: "Hôte" },
        expiresAt: expect.any(String),
      },
    ]);
    await expectNotFound(
      await send(request("DELETE", `/api/v1/taste-blends/${pending}`, { actor: harness.guest })),
    );
    expect((await accept(harness.guest, pending)).status).toBe(204);
    const freshHost = await harness.login("host");
    const freshGuest = await harness.login("guest");
    expect(await listBlends(freshHost)).toEqual([
      {
        kind: "active",
        blendId: pending,
        peer: { id: harness.guest.userId, displayName: "Invité" },
      },
    ]);
    expect(await listBlends(freshGuest)).toEqual([
      { kind: "active", blendId: pending, peer: { id: harness.host.userId, displayName: "Hôte" } },
    ]);
    expect(await listBlends(harness.third)).toEqual([]);
    await expectNotFound(
      await send(request("DELETE", `/api/v1/taste-blends/${pending}`, { actor: harness.third })),
    );
    const revoked = await send(
      request("DELETE", `/api/v1/taste-blends/${pending}`, { actor: freshGuest }),
    );
    expect(revoked.status).toBe(204);
    for (const actor of [harness.host, harness.guest]) {
      await expectNotFound(await result(actor, pending));
    }
    await expectNotFound(
      await send(request("DELETE", `/api/v1/taste-blends/${pending}`, { actor: freshHost })),
    );
    await expectNotFound(await accept(harness.guest, pending));
    expect(await listBlends(freshHost)).toEqual([]);

    const cancelled = await invite(harness.host, "guest");
    expect(
      (await send(request("DELETE", `/api/v1/taste-blends/${cancelled}`, { actor: harness.host })))
        .status,
    ).toBe(204);
    await expectNotFound(await accept(harness.guest, cancelled));
  });

  test("unknown and self recipients get the same response as a known one, matched without case", async () => {
    const shapes = new Set<string>();
    for (const recipientUsername of ["guest", "nobody-here", "host", "GUEST", "HOST"]) {
      const response = await send(
        request("POST", "/api/v1/taste-blends", {
          actor: harness.host,
          body: { recipientUsername },
        }),
      );
      expect(response.status).toBe(201);
      shapes.add(
        Object.keys(await readJsonObject(response))
          .sort()
          .join(","),
      );
    }
    expect([...shapes]).toEqual(["blendId,expiresAt"]);
    expect(await listBlends(harness.guest)).toHaveLength(2);
    expect(await listBlends(harness.host)).toHaveLength(5);
  });

  test("a recipient typed with another case is bound and can accept", async () => {
    const blendId = await invite(harness.host, "GuEsT");
    expect((await accept(harness.guest, blendId)).status).toBe(204);
    await expectNotFound(await accept(harness.third, blendId));
  });
});
