// The daily caps on paid calls, as set by the environment.
import { describe, expect, it } from "vitest";
import { spendCapsFromEnv } from "./spend-caps";

describe("spendCapsFromEnv", () => {
  it("has a cap on everything when nothing is set", () => {
    expect(spendCapsFromEnv({})).toEqual({ answersTotal: 50, summariesPerUser: 50, summariesTotal: 300 });
  });

  it("reads whole numbers; 0 turns a paid call off", () => {
    expect(
      spendCapsFromEnv({ MAX_TOTAL_ANSWERS_PER_DAY: "0", MAX_SUMMARIES_PER_DAY: " 12 ", MAX_TOTAL_SUMMARIES_PER_DAY: "40" }),
    ).toEqual({ answersTotal: 0, summariesPerUser: 12, summariesTotal: 40 });
  });

  it("a mistake never means no limit: nonsense gives the default, a huge number the ceiling", () => {
    for (const bad of ["", " ", "lots", "2.5", "1e9", "Infinity"]) {
      expect(spendCapsFromEnv({ MAX_TOTAL_ANSWERS_PER_DAY: bad }).answersTotal).toBe(50);
    }
    const huge = "999999999";
    expect(
      spendCapsFromEnv({ MAX_TOTAL_ANSWERS_PER_DAY: huge, MAX_SUMMARIES_PER_DAY: huge, MAX_TOTAL_SUMMARIES_PER_DAY: huge }),
    ).toEqual({ answersTotal: 2000, summariesPerUser: 500, summariesTotal: 10000 });
    expect(spendCapsFromEnv({ MAX_SUMMARIES_PER_DAY: "-3" }).summariesPerUser).toBe(0);
  });
});
