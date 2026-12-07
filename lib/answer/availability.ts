// Whether Ask can answer on this server (run 51). /listen reads it on the server and the
// player says why at once when answers are off, instead of opening the mic and
// downloading the listening model (about 154 MB) only to fail after the question.
import { fakeAnswerEnabled } from "./fake-answerer";
import { answersPerDayFromEnv } from "./prompt";

export type AnswersAvailability = "on" | "not_set_up" | "turned_off";

export function answersAvailability(env: Record<string, string | undefined>): AnswersAvailability {
  if (fakeAnswerEnabled(env)) return "on";
  if (!env.ANTHROPIC_API_KEY?.trim()) return "not_set_up";
  if (answersPerDayFromEnv(env.MAX_ANSWERS_PER_DAY) === 0) return "turned_off";
  return "on";
}

export function answersOffNote(availability: AnswersAvailability): string | null {
  switch (availability) {
    case "on":
      return null;
    case "not_set_up":
      return "Answers are not set up on this server yet.";
    case "turned_off":
      return "Answers are turned off on this server.";
  }
}
