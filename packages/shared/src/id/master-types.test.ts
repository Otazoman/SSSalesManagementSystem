import { describe, it, expect } from "vitest";
import { MASTER_TYPES } from "./master-types";

describe("MASTER_TYPES", () => {
  it("キーと接頭辞が重複しない", () => {
    expect(new Set(MASTER_TYPES.map((m) => m.key)).size).toBe(MASTER_TYPES.length);
    expect(new Set(MASTER_TYPES.map((m) => m.defaultPrefix)).size).toBe(MASTER_TYPES.length);
  });
});
