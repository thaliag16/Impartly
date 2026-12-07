// The 20 test questions for GOAL.md Phase 3's latency gate ("median time from end of
// question to first answer audio < 5 s over 20 test questions"). Invented newsletters and
// companies only (SECURITY.md: no real inbox content). "newsletter" questions are answered
// by the summary; "web" questions need facts beyond it, so the model may search.
import type { AnswerContext } from "./types";

export type LatencyQuestion = {
  id: string;
  text: string;
  kind: "newsletter" | "web";
  context: AnswerContext;
};

const LEDGER: AnswerContext = {
  source: "The Invented Ledger",
  subject: "Larkspur Robotics raises a round",
  summary:
    "Larkspur Robotics raised 40 million dollars. Fernhill Capital led it. The company builds warehouse robots and plans to hire sixty engineers next year.",
};

const HARBOR: AnswerContext = {
  source: "Harbor Notes",
  subject: "Ferry timetable changes",
  summary:
    "The harbor ferry adds two evening trips. They start in March. Fares stay the same, and the new boats run every forty minutes after six.",
};

const KITCHEN: AnswerContext = {
  source: "Quiet Kitchen",
  subject: "Why sourdough needs time",
  summary:
    "A slow overnight rise gives sourdough more flavor. The writer keeps the starter at room temperature and feeds it twice a day. Rye flour makes the starter more active.",
};

const q = (id: string, kind: LatencyQuestion["kind"], context: AnswerContext, text: string): LatencyQuestion => ({ id, text, kind, context });

export const LATENCY_QUESTIONS: LatencyQuestion[] = [
  q("ledger-amount", "newsletter", LEDGER, "How much did Larkspur Robotics raise?"),
  q("ledger-lead", "newsletter", LEDGER, "Who led the Larkspur round?"),
  q("ledger-product", "newsletter", LEDGER, "What does Larkspur Robotics actually build?"),
  q("ledger-hiring", "newsletter", LEDGER, "How many engineers are they planning to hire?"),
  q("ledger-when", "newsletter", LEDGER, "When does the hiring happen, this year or next?"),
  q("ledger-warehouse", "web", LEDGER, "What kinds of jobs do warehouse robots usually do?"),
  q("ledger-round-size", "web", LEDGER, "Is forty million dollars a big round for a robotics startup?"),
  q("harbor-trips", "newsletter", HARBOR, "How many evening trips is the ferry adding?"),
  q("harbor-start", "newsletter", HARBOR, "When do the new ferry trips start?"),
  q("harbor-fares", "newsletter", HARBOR, "Are the ferry fares going up?"),
  q("harbor-frequency", "newsletter", HARBOR, "How often do the boats run after six?"),
  q("harbor-electric", "web", HARBOR, "Are electric ferries common for short harbor routes?"),
  q("harbor-sum", "newsletter", HARBOR, "Can you say the ferry changes again, briefly?"),
  q("kitchen-rise", "newsletter", KITCHEN, "Why does a slow rise matter for sourdough?"),
  q("kitchen-feed", "newsletter", KITCHEN, "How often does the writer feed the starter?"),
  q("kitchen-rye", "newsletter", KITCHEN, "Which flour makes the starter more active?"),
  q("kitchen-fridge", "web", KITCHEN, "Can I keep a sourdough starter in the fridge instead?"),
  q("kitchen-temperature", "web", KITCHEN, "What room temperature is best for a starter?"),
  q("kitchen-gluten", "web", KITCHEN, "Is sourdough lower in gluten than other bread?"),
  q("kitchen-where", "newsletter", KITCHEN, "Where does the writer keep the starter?"),
];
