import { describe, expect, it } from "vitest";
import { EXERCISES, MAX_ENTRY as SERVER_MAX_ENTRY } from "../../../api/_lib/health/exercises";
import { MAX_ENTRY } from "../social/syncPayload";
import { SHARED_EXERCISES } from "./catalog";

describe("shared exercises", () => {
  it("match what the API accepts, so one entry can't make every sync fail", () => {
    expect([...SHARED_EXERCISES].sort()).toEqual([...EXERCISES].sort());
    expect(MAX_ENTRY).toBe(SERVER_MAX_ENTRY);
  });
});
