import { Config, Effect, Option, Schema } from "effect";
import { hashPassword } from "../auth/password.ts";
import { databaseLayer } from "../db/database.ts";
import { nowIso, uuidv7 } from "../ids.ts";
import { countUsers, findUserByUsername, insertUser } from "../repositories/users.ts";
import { resolveCliPaths } from "./paths.ts";

const Members = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      username: Schema.String.check(Schema.isBetweenLength(1, 64)),
      password: Schema.String.check(Schema.isBetweenLength(1, 256)),
      displayName: Schema.String.check(Schema.isBetweenLength(1, 128)),
    }),
  ),
);

const { dbPath: filename } = resolveCliPaths();

const program = Effect.gen(function* () {
  const members = yield* Config.schema(Members, "SONAR_MEMBERS_JSON");
  if ((yield* countUsers) === 0) {
    return yield* Effect.fail(
      new Error("refusing to seed members before the owner setup: run POST /auth/setup first"),
    );
  }
  for (const member of members) {
    if (Option.isSome(yield* findUserByUsername(member.username))) {
      process.stdout.write(`member ${member.username} already exists\n`);
      continue;
    }
    yield* insertUser({
      id: uuidv7(),
      username: member.username,
      displayName: member.displayName,
      passwordHash: yield* hashPassword(member.password),
      role: "member",
      createdAt: nowIso(),
    });
    process.stdout.write(`member ${member.username} created\n`);
  }
});

Effect.runPromise(program.pipe(Effect.provide(databaseLayer({ filename })))).catch(
  (error: unknown) => {
    process.stderr.write(`${String(error)}\n`);
    process.exitCode = 1;
  },
);
