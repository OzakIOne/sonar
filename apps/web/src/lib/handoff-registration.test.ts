import { expect, test } from "vitest";
import { forgetRegistration, holdRegistration } from "./handoff-registration.ts";

test("a second tab cannot hold a player that another tab already uses", async () => {
  expect(await holdRegistration("player-1")).toBe(true);
  expect(await holdRegistration("player-1")).toBe(false);
  forgetRegistration();
  await expect.poll(() => holdRegistration("player-1")).toBe(true);
  forgetRegistration();
});
