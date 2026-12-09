import { describe, expect, it } from "vitest";
import { answersAvailability, answersLeftToday, answersOffNote, DAILY_LIMIT_NOTE } from "./availability";

describe("answersAvailability: whether Ask can answer on this server (run 51)", () => {
  it("is on with an API key and a daily cap above 0", () => {
    expect(answersAvailability({ ANTHROPIC_API_KEY: "set" })).toBe("on");
    expect(answersAvailability({ ANTHROPIC_API_KEY: "set", MAX_ANSWERS_PER_DAY: "3" })).toBe("on");
  });

  it("is not set up without a key (an empty or blank key counts as none)", () => {
    expect(answersAvailability({})).toBe("not_set_up");
    expect(answersAvailability({ ANTHROPIC_API_KEY: "  " })).toBe("not_set_up");
  });

  it("is turned off when the daily cap is 0", () => {
    expect(answersAvailability({ ANTHROPIC_API_KEY: "set", MAX_ANSWERS_PER_DAY: "0" })).toBe("turned_off");
  });

  it("is on for the UI tests' free stand-in, never on Vercel", () => {
    expect(answersAvailability({ IMPARTLY_E2E_FAKE_RENDER: "1" })).toBe("on");
    expect(answersAvailability({ IMPARTLY_E2E_FAKE_RENDER: "1", VERCEL: "1" })).toBe("not_set_up");
  });

  it("answers left today: the cap less what the user's own row says, never below 0 (run 52)", () => {
    expect(answersLeftToday(10, [])).toBe(10);
    expect(answersLeftToday(10, [{ answers: 3 }])).toBe(7);
    expect(answersLeftToday(10, [{ answers: 12 }])).toBe(0);
    expect(answersLeftToday(10, null)).toBe(10); // a failed read: the server still counts
    expect(DAILY_LIMIT_NOTE).toBe("You have used today's answers. They reset at midnight UTC.");
  });

  it("says why, in the player's words", () => {
    expect(answersOffNote("not_set_up")).toBe("Answers are not set up on this server yet.");
    expect(answersOffNote("turned_off")).toBe("Answers are turned off on this server.");
    expect(answersOffNote("on")).toBeNull();
  });
});
