import { expect, test } from "vitest";
import { CONTRACT_PATH, CONTRACT_VERSION } from "./index.ts";

test("contract version is semver and the contract path is pinned", () => {
  expect(CONTRACT_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  expect(CONTRACT_PATH).toBe("docs/spec/contract/openapi.yaml");
});
