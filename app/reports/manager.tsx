"use client";

// The /reports screen (run 57): one form per report (name, delivery time, time zone and its
// newsletters, then Save), a Delete button on every report but the first, and on paid a
// "New report" form whose Add button is the screen's one watermelon action. The server
// actions arrive as props from page.tsx (this file imports no server module). Results and
// errors are announced in each form's polite live region.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { DELIVERY_TIMES, timeLabel, timezoneLabel } from "../../lib/schedule/delivery";
import {
  REPORT_ERROR_MESSAGES,
  REPORT_NAME_MAX,
  type CreateOutcome,
  type NewsletterChoice,
  type ReportInput,
  type ReportOutcome,
  type ReportView,
} from "../../lib/reports/types";

export interface ReportActions {
  save(reportId: string, input: ReportInput): Promise<ReportOutcome>;
  create(input: Omit<ReportInput, "feedIds">): Promise<CreateOutcome>;
  remove(reportId: string): Promise<ReportOutcome>;
}

const failed = { ok: false, error: "failed" } as const;

function TimeAndZone({
  deliveryTime,
  timezone,
  timezones,
  onTime,
  onZone,
}: {
  deliveryTime: string;
  timezone: string;
  timezones: string[];
  onTime(v: string): void;
  onZone(v: string): void;
}) {
  const timeId = useId();
  const zoneId = useId();
  const times = DELIVERY_TIMES.includes(deliveryTime) ? DELIVERY_TIMES : [deliveryTime, ...DELIVERY_TIMES];
  const zones = timezones.includes(timezone) ? timezones : [...timezones, timezone];
  return (
    <div className="px-row">
      <div className="px-field px-grow">
        <label htmlFor={timeId} className="px-label">
          Delivery time
        </label>
        <select id={timeId} className="px-input" value={deliveryTime} onChange={(e) => onTime(e.target.value)}>
          {times.map((t) => (
            <option key={t} value={t}>
              {timeLabel(t)}
            </option>
          ))}
        </select>
      </div>
      <div className="px-field px-grow">
        <label htmlFor={zoneId} className="px-label">
          Time zone
        </label>
        <select id={zoneId} className="px-input" value={timezone} onChange={(e) => onZone(e.target.value)}>
          {zones.map((z) => (
            <option key={z} value={z}>
              {timezoneLabel(z)}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

function ReportForm({
  report,
  newsletters,
  timezones,
  actions,
}: {
  report: ReportView;
  newsletters: NewsletterChoice[];
  timezones: string[];
  actions: ReportActions;
}) {
  const router = useRouter();
  const nameId = useId();
  const signature = JSON.stringify(report);
  const [seen, setSeen] = useState(signature);
  const [savedName, setSavedName] = useState(report.name);
  const [name, setName] = useState(report.name);
  const [deliveryTime, setDeliveryTime] = useState(report.deliveryTime);
  const [timezone, setTimezone] = useState(report.timezone);
  const [feedIds, setFeedIds] = useState<string[]>(report.feedIds);
  const [message, setMessage] = useState("");
  const [pending, startTransition] = useTransition();

  // The server's copy changed (after a save, a delete elsewhere or a reload): start from it.
  if (signature !== seen) {
    setSeen(signature);
    setSavedName(report.name);
    setName(report.name);
    setDeliveryTime(report.deliveryTime);
    setTimezone(report.timezone);
    setFeedIds(report.feedIds);
  }

  const toggle = (id: string, on: boolean) =>
    setFeedIds((ids) => (on ? [...ids.filter((x) => x !== id), id] : ids.filter((x) => x !== id)));

  function onSave(e: React.FormEvent) {
    e.preventDefault();
    setMessage("");
    startTransition(async () => {
      const out = await actions.save(report.id, { name, deliveryTime, timezone, feedIds }).catch(() => failed);
      if ("error" in out) {
        setMessage(REPORT_ERROR_MESSAGES[out.error]);
        return;
      }
      setSavedName(name.trim());
      setMessage("Saved.");
      router.refresh();
    });
  }

  function onDelete() {
    setMessage("");
    startTransition(async () => {
      const out = await actions.remove(report.id).catch(() => failed);
      if ("error" in out) {
        setMessage(REPORT_ERROR_MESSAGES[out.error]);
        return;
      }
      router.refresh();
    });
  }

  return (
    <form className="px-card" aria-label={`Report: ${savedName}`} onSubmit={onSave}>
      <div className="px-field">
        <label htmlFor={nameId} className="px-label">
          Name
        </label>
        <input
          id={nameId}
          className="px-input"
          value={name}
          maxLength={REPORT_NAME_MAX}
          required
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <TimeAndZone deliveryTime={deliveryTime} timezone={timezone} timezones={timezones} onTime={setDeliveryTime} onZone={setTimezone} />
      <fieldset className="px-field">
        <legend className="px-label">Newsletters</legend>
        {newsletters.length === 0 ? (
          <p className="px-body px-muted">No newsletters yet. Add some on the Newsletters page.</p>
        ) : (
          newsletters.map((n) => (
            <label key={n.id} className="px-check">
              <input type="checkbox" checked={feedIds.includes(n.id)} onChange={(e) => toggle(n.id, e.target.checked)} />
              <span>{n.title}</span>
            </label>
          ))
        )}
      </fieldset>
      {report.first ? (
        <p className="px-body px-muted">Your first report. Its time is also the one on the Delivery time page.</p>
      ) : null}
      <div className="px-row">
        <button type="submit" className="px-btn" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </button>
        {report.first ? null : (
          <button type="button" className="px-btn px-btn-quiet" disabled={pending} onClick={onDelete}>
            Delete
          </button>
        )}
      </div>
      <p role="status" aria-live="polite" className={message ? (message === "Saved." ? "px-alert px-done" : "px-alert") : undefined}>
        {message}
      </p>
    </form>
  );
}

function NewReportForm({
  defaultZone,
  timezones,
  create,
}: {
  defaultZone: string;
  timezones: string[];
  create: ReportActions["create"];
}) {
  const router = useRouter();
  const nameId = useId();
  const [name, setName] = useState("");
  const [deliveryTime, setDeliveryTime] = useState("18:00");
  const [timezone, setTimezone] = useState(defaultZone);
  const [message, setMessage] = useState("");
  const [pending, startTransition] = useTransition();

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMessage("");
    startTransition(async () => {
      const out = await create({ name, deliveryTime, timezone }).catch(() => failed);
      if ("error" in out) {
        setMessage(REPORT_ERROR_MESSAGES[out.error]);
        return;
      }
      setName("");
      setMessage("Added. Pick its newsletters above and Save.");
      router.refresh();
    });
  }

  return (
    <form className="px-card" aria-label="New report" onSubmit={onSubmit}>
      <h2 className="px-label">New report</h2>
      <div className="px-field">
        <label htmlFor={nameId} className="px-label">
          Name
        </label>
        <input
          id={nameId}
          className="px-input"
          value={name}
          maxLength={REPORT_NAME_MAX}
          required
          placeholder="Evening"
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <TimeAndZone deliveryTime={deliveryTime} timezone={timezone} timezones={timezones} onTime={setDeliveryTime} onZone={setTimezone} />
      <div className="px-row">
        <button type="submit" className="px-btn px-btn-primary" disabled={pending}>
          {pending ? "Adding…" : "Add report"}
        </button>
      </div>
      <p role="status" aria-live="polite" className={message ? "px-alert" : undefined}>
        {message}
      </p>
    </form>
  );
}

export function ReportsManager({
  reports,
  newsletters,
  paid,
  timezones,
  actions,
}: {
  reports: ReportView[];
  newsletters: NewsletterChoice[];
  paid: boolean;
  timezones: string[];
  actions: ReportActions;
}) {
  return (
    <>
      {paid ? null : (
        <p className="px-body" data-testid="plan-line">
          Free plan: one report with up to 3 newsletters.
        </p>
      )}
      {reports.length === 0 ? (
        // A new account has no report until its first newsletter is picked (private.ensure_report;
        // polish, fresh-eyes review 2): say so and lead there.
        <section className="px-card px-field" data-testid="reports-empty">
          <p className="px-body">
            <strong>No report yet.</strong> Your first report starts when you pick your first newsletter.
          </p>
          <Link href="/newsletters" className="px-btn px-btn-primary">
            Pick newsletters
          </Link>
        </section>
      ) : null}
      {reports.map((r) => (
        <ReportForm key={r.id} report={r} newsletters={newsletters} timezones={timezones} actions={actions} />
      ))}
      {paid ? <NewReportForm defaultZone={reports[0]?.timezone ?? "UTC"} timezones={timezones} create={actions.create} /> : null}
    </>
  );
}
