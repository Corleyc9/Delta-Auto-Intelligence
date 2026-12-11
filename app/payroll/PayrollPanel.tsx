"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { centralCalendarDay } from "../lib/calendar";
import { defaultSettings } from "./defaults";
import { addDays, calculateWeek, formatClock, parseClock, payWeekContaining, sheetMissingChecks, weekCsv, weekStartsForYear, type TowCall } from "./engine";
import { PIN_STATUS_TIMEOUT_MS, payrollSessionRequest, pinSaveError, pinScreenForStatus, pinStatusTimeout } from "./pin";
import { reconcileTows } from "./reconcile";
import { overpaymentReport, towBacktest } from "./report";
import historyJson from "./sheet-history.json";
import { priorRatesFor } from "./service";
import { emptyWeekState, type Holiday, type PayrollSettings, type WeekState } from "./types";

type Bundle = {
  weekStart: string;
  weekEnd: string;
  due: string;
  locked: boolean;
  finalized: boolean;
  week: WeekState;
  sources: {
    technicians: Array<{ name: string; billedHours: number }>;
    writers: Array<{ name: string; posted: number | null }>;
    shop: { grossProfit: number; totalSales: number } | null;
    notes: string[];
  };
  financials: { profitSales: number; partsOther: number; sublet: number; partsCost: number; feesCost: number; source: string } | null;
  tows: TowCall[];
};

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const history = historyJson as { techs: Parameters<typeof overpaymentReport>[0]; tows: Parameters<typeof towBacktest>[0] };
const DAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export default function PayrollPanel(_props: { weekly?: unknown; lastWeek?: unknown; weeklyWriters?: unknown; lastWeekWriters?: unknown }) {
  void _props;
  const [tab, setTab] = useState<"week" | "cash" | "inbox" | "report" | "settings">("week");
  const [weekDate, setWeekDate] = useState(centralCalendarDay());
  const [settings, setSettings] = useState<PayrollSettings>(defaultSettings());
  const [week, setWeek] = useState<WeekState>(emptyWeekState());
  const [bundle, setBundle] = useState<Bundle | null>(null);
  const [error, setError] = useState("");
  const [savedAt, setSavedAt] = useState("");
  const [pinState, setPinState] = useState<"loading" | "create" | "enter" | "ready" | "error">("loading");
  const [pinSource, setPinSource] = useState<"secret" | "stored" | "create">("create");
  const [pinError, setPinError] = useState("");
  const [createFirst, setCreateFirst] = useState("");
  const range = payWeekContaining(weekDate, settings.weekStartDay);

  function applyPinStatus(response: Response, data: { configured?: boolean; source?: string; authenticated?: boolean; error?: string; lockedUntil?: string } | null) {
    const screen = pinScreenForStatus(response.status, data);
    if (screen === "error") { setPinState("error"); setPinError(data?.error || "Could not check the payroll PIN."); return; }
    if (screen === "create") { setPinState("create"); setPinSource("create"); return; }
    setPinSource(data?.source === "secret" ? "secret" : "stored");
    setPinState(screen);
    if (data?.lockedUntil) setPinError("Too many attempts. Payroll is locked for 15 minutes.");
  }

  function readPinStatus() {
    const request = payrollSessionRequest();
    let pending: Promise<Response>;
    try {
      pending = fetch(request.url, request.init);
    } catch {
      setPinState("error");
      setPinError("Could not check the payroll PIN.");
      return Promise.resolve();
    }
    const deadline = pinStatusTimeout(PIN_STATUS_TIMEOUT_MS);
    return Promise.race([pending, deadline.promise]).then(async (response) => {
      deadline.cancel();
      applyPinStatus(response, await response.json().catch(() => null));
    }).catch((caught) => {
      deadline.cancel();
      setPinState("error");
      setPinError(caught instanceof Error && caught.message === "timeout" ? "Checking the payroll PIN timed out." : "Could not check the payroll PIN.");
    });
  }

  useEffect(() => {
    let cancel = false;
    const request = payrollSessionRequest();
    const deadline = pinStatusTimeout(PIN_STATUS_TIMEOUT_MS);
    const pending = Promise.resolve().then(() => fetch(request.url, request.init));
    Promise.race([pending, deadline.promise]).then(async (response) => {
      deadline.cancel();
      const data = await response.json().catch(() => null);
      if (!cancel) applyPinStatus(response, data);
    }).catch((caught) => {
      deadline.cancel();
      if (!cancel) {
        setPinState("error");
        setPinError(caught instanceof Error && caught.message === "timeout" ? "Checking the payroll PIN timed out." : "Could not check the payroll PIN.");
      }
    });
    return () => { cancel = true; deadline.cancel(); };
  }, []);

  useEffect(() => {
    if (pinState !== "ready") return;
    fetch("/api/payroll/settings", { cache: "no-store" }).then((response) => response.json()).then((data) => { if (data.settings) setSettings(data.settings); }).catch(() => setError("Could not load payroll settings."));
  }, [pinState]);

  useEffect(() => {
    if (pinState !== "ready") return;
    let cancel = false;
    fetch(`/api/payroll/week?week=${range.start}`, { cache: "no-store" }).then(async (response) => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load the week");
      if (cancel) return;
      setBundle(data);
      setWeek(data.week || emptyWeekState());
      setError("");
    }).catch((caught) => { if (!cancel) setError(caught instanceof Error ? caught.message : "Could not load the week"); });
    return () => { cancel = true; };
  }, [range.start, pinState]);

  const payroll = useMemo(() => {
    if (!bundle) return null;
    const result = calculateWeek({
      settings,
      week,
      hours: hoursFrom(settings, week, bundle),
      priorRates: priorRatesFor(settings, range.start),
      writerSales: salesFrom(settings, week, bundle),
      tows: bundle.tows || [],
      today: centralCalendarDay(),
      asOf: range.end,
      managerLive: bundle.financials,
    });
    const present = new Set((bundle.tows || []).map((call) => call.driverId));
    result.checks.push(...sheetMissingChecks({ settings, weekStart: range.start, today: centralCalendarDay(), driversWithEntries: present }));
    return result;
  }, [bundle, settings, week, range.start, range.end]);

  async function saveWeek(next = week, unlock = false) {
    const response = await fetch("/api/payroll/week", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ weekStart: range.start, week: next, unlock }) });
    const data = await response.json();
    if (!response.ok) { setError(data.error || "Could not save"); return; }
    setSavedAt(data.updatedAt || new Date().toISOString());
    setWeek(data.week || next);
    setBundle(data);
    setError("");
  }

  async function saveSettings(next: PayrollSettings) {
    const response = await fetch("/api/payroll/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ settings: next }) });
    const data = await response.json();
    if (!response.ok) { setError(data.error || "Could not save settings"); return; }
    setSettings(data.settings || next);
    setSavedAt(data.updatedAt || "");
  }

  function downloadCsv() {
    if (!payroll) return;
    const blob = new Blob([weekCsv(payroll)], { type: "text/csv" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `payroll-${range.start}.csv`;
    link.click();
  }

  const locked = Boolean(week.locked || week.finalized);
  if (pinState !== "ready") return <PinGate state={pinState} message={pinError} firstPin={createFirst} onUnlocked={() => { setPinError(""); setCreateFirst(""); setPinState("ready"); }} onMessage={setPinError} onRetry={() => { setPinState("loading"); setPinError(""); void readPinStatus(); }} onStartCreate={(pin) => { setCreateFirst(pin); setPinSource("create"); setPinState("create"); setPinError(pin ? "Enter the same PIN again." : ""); }} />;

  return <section className="payroll-page">
    <div className="page-heading no-print">
      <div>
        <p className="panel-kicker">PAYROLL · MANAGER LOGIN</p>
        <h2>Weekly payroll</h2>
        <p>Wednesday–Tuesday unless you change the week start. Dashboard login plus the payroll PIN. Technicians on the shop PIN cannot open this page.</p>
      </div>
      <div className="payroll-heading-actions">
        <div className="lead-tabs">
          {([["week", "This week"], ["cash", "Cash YTD"], ["inbox", "Requests"], ["report", "History"], ["settings", "Settings"]] as const).map(([item, label]) => <button key={item} className={tab === item ? "active" : ""} onClick={() => setTab(item)}>{label}</button>)}
          <button type="button" onClick={async () => { await fetch("/api/payroll/session", { method: "DELETE" }); setBundle(null); setPinState("enter"); }}>Lock payroll</button>
        </div>
      </div>
    </div>
    {error && <div className="login-error">{error}</div>}
    {tab === "week" && payroll && <WeekView range={range} due={bundle?.due || ""} payroll={payroll} week={week} locked={locked} notes={bundle?.sources.notes || []} gross={bundle?.sources.shop?.grossProfit ?? null} savedAt={savedAt} settings={settings} onWeekDate={setWeekDate} weekDate={weekDate} onWeek={setWeek} onSave={() => saveWeek(week)} onLock={() => { const pending = payroll.drivers.flatMap((driver) => driver.calls).filter((call) => call.checks.some((check) => check.code === "invoice_detail")); if (pending.length) { setError(`Cannot lock this week. ${pending.length} Towbook calls still need invoice detail.`); return; } saveWeek({ ...week, locked: true, finalized: true, lockedAt: new Date().toISOString() }); }} onUnlock={() => saveWeek({ ...week, locked: false, finalized: false, lockedAt: null }, true)} onCsv={downloadCsv} onReload={() => fetch(`/api/payroll/week?week=${range.start}`, { cache: "no-store" }).then((response) => response.json()).then(setBundle)} />}
    {tab === "cash" && <CashYear onOpenWeek={(start) => { setWeekDate(start); setTab("week"); }} />}
    {tab === "inbox" && <Inbox settings={settings} weekStart={range.start} />}
    {tab === "report" && <Report />}
    {tab === "settings" && <SettingsForm settings={settings} pinSource={pinSource} onChange={setSettings} onSave={() => saveSettings(settings)} />}
  </section>;
}

function hoursFrom(settings: PayrollSettings, week: WeekState, bundle: Bundle) {
  const hours: Record<string, { hours: number; source: "tekmetric" | "manual" | "missing" }> = {};
  for (const plan of settings.technicians) {
    if (week.hourOverrides[plan.id] != null) hours[plan.id] = { hours: Number(week.hourOverrides[plan.id]) || 0, source: "manual" };
    else {
      const live = bundle.sources.technicians.find((tech) => tech.name.toLowerCase() === plan.name.toLowerCase() || plan.aliases.some((alias) => alias.toLowerCase() === tech.name.toLowerCase()));
      hours[plan.id] = live ? { hours: live.billedHours, source: "tekmetric" } : { hours: 0, source: "missing" };
    }
  }
  return hours;
}

function salesFrom(settings: PayrollSettings, week: WeekState, bundle: Bundle) {
  const sales: Record<string, { amount: number; source: "tekmetric" | "manual" | "missing" }> = {};
  for (const person of settings.writers.people) {
    if (week.writerSales[person.id] != null) sales[person.id] = { amount: Number(week.writerSales[person.id]) || 0, source: "manual" };
    else {
      const live = bundle.sources.writers.find((writer) => writer.name.toLowerCase().includes(person.name.split(" ")[0].toLowerCase()));
      sales[person.id] = live && live.posted != null ? { amount: live.posted, source: "tekmetric" } : { amount: 0, source: "missing" };
    }
  }
  return sales;
}

function WeekView(props: {
  range: { start: string; end: string }; due: string; payroll: ReturnType<typeof calculateWeek>; week: WeekState; locked: boolean;
  notes: string[]; gross: number | null; savedAt: string; settings: PayrollSettings; weekDate: string;
  onWeekDate: (value: string) => void; onWeek: (week: WeekState) => void; onSave: () => void; onLock: () => void; onUnlock: () => void; onCsv: () => void; onReload: () => void;
}) {
  const { payroll, week, settings } = props;
  function patch(next: WeekState) { props.onWeek(next); }
  return <>
    <div className="payroll-save-line no-print">
      <strong>{props.range.start} – {props.range.end}</strong>
      <span>Sheets due {props.due} ({DAY[settings.sheetDueDay]}). {props.savedAt ? `Saved ${new Date(props.savedAt).toLocaleString()}` : "Not saved yet"}</span>
    </div>
    <WeekPicker range={props.range} weekStartDay={settings.weekStartDay} savedAt={props.savedAt} locked={props.locked} payroll={payroll} onWeekDate={props.onWeekDate} />
    <div className="payroll-heading-actions no-print" style={{ marginBottom: 12 }}>
      <button type="button" onClick={props.onSave} disabled={props.locked}>Save week</button>
      <button type="button" onClick={props.onCsv}>Export CSV</button>
      <button type="button" onClick={() => window.print()}>Print / PDF</button>
      {props.locked ? <button type="button" onClick={props.onUnlock}>Unlock week</button> : <button type="button" onClick={props.onLock}>Lock week</button>}
    </div>
    {props.locked && <div className="payroll-warning">This week is locked. Unlock it before changing numbers. Cfo can still write if the call passes unlock: true.</div>}
    <div className="payroll-total payroll-cash-banner"><small>Total Cash Needed</small><strong>{money.format(payroll.totalCash)}</strong><span>Check pay {money.format(payroll.totalCheck)}. Combined {money.format(payroll.combinedPay)}. Cash Needed lights up when Stacy or Andrew is over the threshold. Type the cash amount. It is not filled in for you.</span></div>
    <div className="payroll-total"><small>Payroll total</small><strong>{money.format(payroll.combinedPay)}</strong><span>Technicians include guaranteed base. Writer line is the commission pool. Tow pay is commission plus stipends. Devin Corley weekly cash is added on top of his QuickBooks check.</span></div>
    {payroll.checks.length > 0 && <div className="payroll-warning">{payroll.checks.map((check) => <div key={`${check.code}-${check.employee}-${check.message}`}>{check.message}</div>)}</div>}
    <h3 className="payroll-section-title">Technicians</h3>
    <div className="payroll-tech-grid">{payroll.techs.map((tech) => <article className={tech.cashNeeded ? "payroll-tech payroll-cash-needed" : "payroll-tech"} key={tech.id}>
      <div className="payroll-card-title"><div><strong>{tech.name}</strong><span>{tech.hoursSource === "tekmetric" ? "Tekmetric billed hours" : tech.hoursSource === "manual" ? "Manual hours" : "Hours not in Tekmetric"}{tech.cashNeeded ? " · Cash Needed" : ""}</span></div><b>{money.format(tech.payTotal)}</b></div>
      {tech.cashNeeded && <div className="payroll-warning">Cash Needed. Gross pay is over {money.format(tech.cashNeededThreshold || 0)}. Type how much cash they get. The check is the rest, and the QuickBooks billed-hours line drops by that amount.</div>}
      {tech.paidAboveEarned && <div className="payroll-warning">Paid above earned tier. Difference {money.format(tech.aboveEarnedDollars)}.</div>}
      <div className="payroll-metrics">
        <span><small>Hours</small><strong>{tech.billedHours.toFixed(2)}</strong></span>
        <span><small>Earned tier</small><strong>{tech.earnedTierHours} @ {money.format(tech.earnedRate)}</strong></span>
        <span><small>Rate used</small><strong>{money.format(tech.rate)}</strong></span>
        <span><small>Production</small><strong>{money.format(tech.production)}</strong></span>
        {tech.salaryPay > 0 && <span><small>Salary</small><strong>{money.format(tech.salaryPay)}</strong></span>}
        <span><small>{tech.guaranteedBase ? "Guaranteed base" : "Base"}</small><strong>{money.format(tech.base)}</strong></span>
        <span><small>Bonus</small><strong>{money.format(tech.bonus)}</strong></span>
        <span><small>QB billed hours</small><strong>{tech.qbBilledHoursLine == null ? "QB base rate not set" : money.format(tech.qbBilledHoursLine)}</strong></span>
        {tech.nonWage > 0 && <span><small>Reimbursement, not wages</small><strong>{money.format(tech.nonWage)}</strong></span>}
        <span><small>Check Pay</small><strong>{money.format(tech.checkPay)}</strong></span>
        <span><small>Cash Needed</small><strong>{tech.cashNeeded ? "Yes" : tech.cashPay > 0 ? money.format(tech.cashPay) : "—"}</strong></span>
        <span><small>Total Pay</small><strong>{money.format(tech.payTotal)}</strong></span>
      </div>
      <label className={tech.cashNeeded ? "payroll-cash-input" : "payroll-cash-input quiet"}>Cash Pay<input disabled={props.locked} type="number" step="0.01" min="0" value={week.cashPay?.[tech.id] ?? ""} placeholder={tech.cashMode === "addition" ? `Default ${settings.technicians.find((item) => item.id === tech.id)?.defaultCashPay ?? 0}` : "Type the cash amount"} onChange={(event) => { const cashPay = { ...(week.cashPay || {}) }; if (event.target.value === "") delete cashPay[tech.id]; else cashPay[tech.id] = Number(event.target.value); patch({ ...week, cashPay }); }} /></label>
      <details className="payroll-overrides">
        <summary>Adjust / Overrides</summary>
        <div className="payroll-input-grid">
          <label>Manual hours<input disabled={props.locked} type="number" step="0.01" value={week.hourOverrides[tech.id] ?? ""} placeholder="Tekmetric" onChange={(event) => { const hourOverrides = { ...week.hourOverrides }; if (event.target.value === "") delete hourOverrides[tech.id]; else hourOverrides[tech.id] = Number(event.target.value); patch({ ...week, hourOverrides }); }} /></label>
          <label>Tier override (hours)<input disabled={props.locked} type="number" value={tierNote(week, tech.id).hours} placeholder={String(tech.earnedTierHours)} onChange={(event) => setTier(patch, week, tech.id, event.target.value, tierNote(week, tech.id).note)} /></label>
          <label>Override note<input disabled={props.locked} value={tierNote(week, tech.id).note} onChange={(event) => setTier(patch, week, tech.id, String(tierNote(week, tech.id).hours), event.target.value)} /></label>
          <label>PTO / holiday hours<input disabled={props.locked} type="number" step="0.01" value={ptoHours(week, tech.id) || ""} onChange={(event) => setAdjustment(patch, week, tech.id, "pto", { hours: Number(event.target.value) || 0 })} /></label>
          <label>Cash advance<input disabled={props.locked} type="number" step="0.01" value={sumKind(week, tech.id, "cash_advance") || ""} onChange={(event) => setAdjustment(patch, week, tech.id, "cash_advance", { amount: Number(event.target.value) || 0 })} /></label>
          <label>Reimbursement<input disabled={props.locked} type="number" step="0.01" value={sumKind(week, tech.id, "reimbursement") || ""} onChange={(event) => setAdjustment(patch, week, tech.id, "reimbursement", { amount: Number(event.target.value) || 0 })} /></label>
          <label>Extra pay<input disabled={props.locked} type="number" step="0.01" value={sumKind(week, tech.id, "bonus") || ""} onChange={(event) => setAdjustment(patch, week, tech.id, "bonus", { amount: Number(event.target.value) || 0 })} /></label>
        </div>
      </details>
    </article>)}</div>
    <h3 className="payroll-section-title">Service writers</h3>
    <article className="payroll-wide-card">
      <div className="payroll-card-title"><div><strong>Posted sales × {settings.writers.commissionPercent}% − this week’s bases</strong><span>Base {money.format(payroll.writers.baseSalaries)}. Unpaid leftover {money.format(payroll.writers.undistributed)}.</span></div><b>{money.format(payroll.writers.people.reduce((sum, person) => sum + person.share, 0))}</b></div>
      <div className="payroll-result-row">{payroll.writers.people.map((person) => <span key={person.id}>{person.name} {person.tenureYears}y {person.tenureSource === "experience" ? "experience" : "from hire date"} {person.splitPercent}% {person.salesSource} sales <b>{money.format(person.sales)}</b> base <b>{money.format(person.baseSalary)}</b> share <b>{money.format(person.share)}</b></span>)}</div>
      <details className="payroll-overrides"><summary>Adjust / Overrides</summary>
      <div className="payroll-input-grid">
        <label>Combined base this week<input disabled={props.locked} type="number" step="0.01" value={week.writerBaseSalaries ?? ""} placeholder={`Default ${settings.writers.baseSalaries}`} onChange={(event) => patch({ ...week, writerBaseSalaries: event.target.value === "" ? null : Number(event.target.value) })} /></label>
        {settings.writers.people.map((person) => <label key={person.id}>{person.name} base this week<input disabled={props.locked} type="number" step="0.01" value={week.writerBases[person.id] ?? ""} placeholder={`${person.payStyle === "hourly" ? "Hourly total" : "Salary"} default ${person.baseSalary}`} onChange={(event) => { const writerBases = { ...week.writerBases }; if (event.target.value === "") delete writerBases[person.id]; else writerBases[person.id] = Number(event.target.value); patch({ ...week, writerBases }); }} /></label>)}
        {settings.writers.people.map((person) => <label key={`${person.id}-sales`}>{person.name} sales override<input disabled={props.locked} type="number" step="0.01" value={week.writerSales[person.id] ?? ""} placeholder="Tekmetric Posted" onChange={(event) => { const writerSales = { ...week.writerSales }; if (event.target.value === "") delete writerSales[person.id]; else writerSales[person.id] = Number(event.target.value); patch({ ...week, writerSales }); }} /></label>)}
      </div></details>
    </article>
    <h3 className="payroll-section-title">Service manager</h3>
    <article className="payroll-wide-card">
      <div className="payroll-card-title"><div><strong>{payroll.manager.name}</strong><span>{payroll.manager.source === "missing" ? "Waiting for the shop reader" : payroll.manager.source === "manual" ? "Manual override" : `Tekmetric ${payroll.manager.source}`}. Subtotal profit {money.format(payroll.manager.profitSales)} minus sublet {money.format(payroll.manager.sublet)}. Parts cost {money.format(payroll.manager.partsCost)}{settings.manager.subtractPartsCost ? " is subtracted" : " is not subtracted"}.</span></div><b>{money.format(payroll.manager.pay)}</b></div>
      <details className="payroll-overrides"><summary>Adjust / Overrides</summary>
      <div className="payroll-input-grid">
        <label>Subtotal profit override<input disabled={props.locked} type="number" step="0.01" value={week.manager.profitSales ?? ""} placeholder="End of Day Subtotal" onChange={(event) => patch({ ...week, manager: { ...week.manager, profitSales: event.target.value === "" ? null : Number(event.target.value) } })} /></label>
        <label>Parts / other<input disabled={props.locked} type="number" step="0.01" value={week.manager.partsOther ?? ""} onChange={(event) => patch({ ...week, manager: { ...week.manager, partsOther: event.target.value === "" ? null : Number(event.target.value) } })} /></label>
        <label>Sublet<input disabled={props.locked} type="number" step="0.01" value={week.manager.sublet ?? ""} onChange={(event) => patch({ ...week, manager: { ...week.manager, sublet: event.target.value === "" ? null : Number(event.target.value) } })} /></label>
      </div></details>
      <div className="payroll-result-row"><span>Profit <b>{money.format(payroll.manager.profit)}</b></span><span>Bracket <b>{(payroll.manager.bracketRate * 100).toFixed(2)}%</b></span></div>
    </article>
    <h3 className="payroll-section-title">Tow drivers</h3>
    <p className="payroll-warning">Commission uses the driver percent of the call after storage, fuel surcharge, taxes, and admin fee. Business hours are {formatClock(settings.businessHours.startMinute)}–{formatClock(settings.businessHours.endMinute)} Central, Monday–Friday. Calls in those hours are shown and earn nothing. Shop holidays count as on-call{settings.holidayCountsAsOnCall ? "" : " only if you turn that setting on"}.</p>
    {payroll.drivers.map((driver) => <article className="payroll-wide-card" key={driver.id}>
      <div className="payroll-card-title"><div><strong>{driver.name}</strong><span>{(driver.percent * 100).toFixed(0)}% of the commission base. No-call night default {money.format(settings.drivers.find((item) => item.id === driver.id)?.noCallNightAmount || 0)}.</span></div><b>{money.format(driver.pay)}</b></div>
      <div className="payroll-result-row">{driver.calls.map((call) => <span key={call.id}>{call.entryDate} {call.minute == null ? "" : formatClock(call.minute)} {call.externalId ? `#${call.externalId}` : ""} {call.description || call.kind} <b>{money.format(call.pay)}</b> {call.checks.some((check) => check.code === "invoice_detail") ? "provisional, needs invoice detail" : call.onCall ? call.classReason : "business hours"}</span>)}</div>
      <details className="payroll-overrides"><summary>Adjust / Overrides</summary>
      {driver.calls.filter((call) => call.source === "towbook" && call.kind === "call").map((call) => <InvoiceFees key={`${call.id}-fees`} call={call} week={props.range.start} locked={props.locked} onSaved={props.onReload} />)}
      {!props.locked && <TowForm driverId={driver.id} week={props.range.start} onAdded={props.onReload} />}
      </details>
    </article>)}
    <details className="payroll-overrides"><summary>Adjust / Overrides · Towbook import</summary>
    <TowbookBox week={props.range.start} flags={reconcileTows(props.payroll.drivers.flatMap((driver) => driver.calls), settings.drivers)} onImported={props.onReload} locked={props.locked} />
    </details>
    <div className="payroll-warning">{props.notes.map((note) => <div key={note}>{note}</div>)}</div>
  </>;
}

function tierNote(week: WeekState, id: string) {
  const item = [...week.adjustments].reverse().find((adjustment) => adjustment.employeeId === id && adjustment.kind === "tier_override");
  return { hours: item?.tierHours ?? "", note: item?.reason ?? "" };
}

function setTier(patch: (week: WeekState) => void, week: WeekState, id: string, hours: string, note: string) {
  const rest = week.adjustments.filter((item) => !(item.employeeId === id && item.kind === "tier_override"));
  if (hours === "") { patch({ ...week, adjustments: rest }); return; }
  patch({ ...week, adjustments: [...rest, { id: `tier-${id}`, employeeId: id, kind: "tier_override", amount: 0, hours: 0, tierHours: Number(hours), reason: note }] });
}

function ptoHours(week: WeekState, id: string) {
  return week.adjustments.filter((item) => item.employeeId === id && item.kind === "pto").reduce((sum, item) => sum + item.hours, 0);
}

function sumKind(week: WeekState, id: string, kind: "cash_advance" | "reimbursement" | "bonus") {
  return week.adjustments.filter((item) => item.employeeId === id && item.kind === kind).reduce((sum, item) => sum + item.amount, 0);
}

function setAdjustment(patch: (week: WeekState) => void, week: WeekState, id: string, kind: "pto" | "cash_advance" | "reimbursement" | "bonus", value: { hours?: number; amount?: number }) {
  const rest = week.adjustments.filter((item) => !(item.employeeId === id && item.kind === kind));
  patch({ ...week, adjustments: [...rest, { id: `${kind}-${id}`, employeeId: id, kind, amount: value.amount ?? 0, hours: value.hours ?? 0, tierHours: null, reason: "" }] });
}

function InvoiceFees({ call, week, locked, onSaved }: { call: { id: string; externalId?: string | null; grossServices?: number | null; fuelSurcharge?: number | null; adminFee?: number | null; otherExcluded?: number | null; otherExcludedNote?: string }; week: string; locked: boolean; onSaved: () => void }) {
  const [fuel, setFuel] = useState(call.fuelSurcharge ?? "");
  const [admin, setAdmin] = useState(call.adminFee ?? "");
  const [other, setOther] = useState(call.otherExcluded ?? "");
  const [note, setNote] = useState(call.otherExcludedNote || "");
  const [message, setMessage] = useState("");
  async function save() {
    const response = await fetch("/api/payroll/tows", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ week, entries: [{ callNumber: call.externalId, fuelSurcharge: fuel === "" ? null : Number(fuel), adminFee: admin === "" ? null : Number(admin), otherExcluded: other === "" ? null : Number(other), otherExcludedNote: note }] }),
    });
    const data = await response.json();
    if (!response.ok) { setMessage(data.error || "Could not save invoice fees"); return; }
    setMessage("Saved");
    onSaved();
  }
  return <div className="payroll-input-grid no-print">
    <span>Call {call.externalId} gross towing {call.grossServices ?? ""}</span>
    <label>Fuel surcharge<input disabled={locked} type="number" step="0.01" value={fuel} placeholder="0 if none" onChange={(event) => setFuel(event.target.value)} /></label>
    <label>Admin fee<input disabled={locked} type="number" step="0.01" value={admin} placeholder="0 if none" onChange={(event) => setAdmin(event.target.value)} /></label>
    <label>Other excluded<input disabled={locked} type="number" step="0.01" value={other} onChange={(event) => setOther(event.target.value)} /></label>
    <label>Note<input disabled={locked} value={note} onChange={(event) => setNote(event.target.value)} /></label>
    <button type="button" disabled={locked} onClick={() => void save()}>Save invoice fees</button>
    {message && <span>{message}</span>}
  </div>;
}

function TowbookBox({ week, flags, onImported, locked }: { week: string; flags: ReturnType<typeof reconcileTows>; onImported: () => void; locked: boolean }) {
  const [message, setMessage] = useState("");
  async function upload(event: FormEvent) {
    event.preventDefault();
    const file = (event.currentTarget as HTMLFormElement).querySelector<HTMLInputElement>("input[type=file]")?.files?.[0];
    if (!file) return;
    const spreadsheet = file.name.toLowerCase().endsWith(".xlsx");
    const response = await fetch("/api/payroll/towbook", { method: "POST", headers: { "Content-Type": spreadsheet ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "text/csv" }, body: spreadsheet ? await file.arrayBuffer() : await file.text() });
    const data = await response.json();
    if (!response.ok) { setMessage(data.error || "Import failed"); return; }
    setMessage(`Imported ${data.imported} calls.${(data.skipped || []).length ? ` Skipped: ${data.skipped.join("; ")}` : ""}`);
    onImported();
  }
  return <article className="payroll-wide-card">
    <h3 className="payroll-section-title">Towbook vs driver sheet · {week}</h3>
    <p>Towbook calls pay themselves. The paper sheet, a photo sent to Cfo, or a row typed here is the check against Towbook.</p>
    {!locked && <form onSubmit={upload} className="no-print"><label>Towbook Call Analysis (.xlsx or .csv)<input type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" /></label><button type="submit">Import Towbook export</button></form>}
    {message && <div className="payroll-warning">{message}</div>}
    {flags.length === 0 ? <p>No sheet-versus-Towbook differences for this week.</p> : <div className="payroll-warning">{flags.map((flag) => <div key={`${flag.code}-${flag.message}`}>{flag.message}</div>)}</div>}
  </article>;
}

function TowForm({ driverId, week, onAdded }: { driverId: string; week: string; onAdded: () => void }) {
  const [date, setDate] = useState(week);
  const [time, setTime] = useState("19:00");
  const [description, setDescription] = useState("");
  const [total, setTotal] = useState("");
  const [storage, setStorage] = useState("");
  const [fuel, setFuel] = useState("");
  const [tax, setTax] = useState("");
  const [admin, setAdmin] = useState("");
  const [direct, setDirect] = useState("");
  const [kind, setKind] = useState("call");
  const [message, setMessage] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    const response = await fetch("/api/payroll/tows", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        week, driver: driverId, batchId: `ui-${crypto.randomUUID()}`,
        entries: [kind === "call" ? { date, time, description, ticketTotal: Number(total) || 0, excluded: { storage: Number(storage) || 0, fuel: Number(fuel) || 0, tax: Number(tax) || 0, admin: Number(admin) || 0 }, ...(direct === "" ? {} : { commission: Number(direct) }) } : { kind: "no_call_night", date, description }],
      }),
    });
    const data = await response.json();
    if (!response.ok) { setMessage(data.error || "Could not add the call"); return; }
    setMessage("Added");
    onAdded();
  }
  return <form onSubmit={submit} className="payroll-input-grid no-print">
    <label>Type<select value={kind} onChange={(event) => setKind(event.target.value)}><option value="call">Call</option><option value="no_call_night">No-call night</option></select></label>
    <label>Date<input type="date" value={date} onChange={(event) => setDate(event.target.value)} required /></label>
    {kind === "call" && <label>Time<input value={time} onChange={(event) => setTime(event.target.value)} placeholder="19:30" required /></label>}
    <label>Description<input value={description} onChange={(event) => setDescription(event.target.value)} /></label>
    {kind === "call" && <>
      <label>Call total<input type="number" step="0.01" value={total} onChange={(event) => setTotal(event.target.value)} /></label>
      <label>Storage<input type="number" step="0.01" value={storage} onChange={(event) => setStorage(event.target.value)} /></label>
      <label>Fuel surcharge<input type="number" step="0.01" value={fuel} onChange={(event) => setFuel(event.target.value)} /></label>
      <label>Taxes<input type="number" step="0.01" value={tax} onChange={(event) => setTax(event.target.value)} /></label>
      <label>Admin fee<input type="number" step="0.01" value={admin} onChange={(event) => setAdmin(event.target.value)} /></label>
      <label>Direct commission (optional)<input type="number" step="0.01" value={direct} onChange={(event) => setDirect(event.target.value)} placeholder="History or odd case" /></label>
    </>}
    <button type="submit">Add entry</button>
    {message && <span>{message}</span>}
    {kind === "call" && parseClock(time) == null && <span>Use 24-hour HH:MM</span>}
  </form>;
}

function Inbox({ settings, weekStart }: { settings: PayrollSettings; weekStart: string }) {
  const [requests, setRequests] = useState<Array<Record<string, unknown>>>([]);
  const [submitter, setSubmitter] = useState("");
  const [text, setText] = useState("");
  const [type, setType] = useState("note");
  const [driver, setDriver] = useState(settings.drivers[0]?.id || "josh");
  const [employee, setEmployee] = useState("");
  const [week, setWeek] = useState(weekStart);
  const [message, setMessage] = useState("");
  function load() { fetch("/api/payroll/requests?status=all", { cache: "no-store" }).then((response) => response.json()).then((data) => setRequests(data.requests || [])); }
  useEffect(load, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    const form = new FormData(event.currentTarget as HTMLFormElement);
    form.set("type", type); form.set("submitter", submitter); form.set("text", text); form.set("driver", driver); form.set("employee", employee); form.set("week", week);
    const response = await fetch("/api/payroll/requests", { method: "POST", body: form });
    const data = await response.json();
    if (!response.ok) { setMessage(data.error || "Could not send the request"); return; }
    setMessage(data.request?.notificationStatus === "failed" ? "Saved. Notification failed." : "Sent to Cfo.");
    setText("");
    load();
  }
  return <div>
    <form onSubmit={submit} className="payroll-wide-card no-print">
      <h3 className="payroll-section-title">Hand work to Cfo</h3>
      <div className="payroll-input-grid">
        <label>Your name<input value={submitter} onChange={(event) => setSubmitter(event.target.value)} required /></label>
        <label>Type<select value={type} onChange={(event) => setType(event.target.value)}><option value="note">Note</option><option value="tow_sheet">Tow sheet photos</option></select></label>
        <label>Week<input type="date" value={week} onChange={(event) => setWeek(event.target.value)} /></label>
        <label>Driver<select value={driver} onChange={(event) => setDriver(event.target.value)}>{settings.drivers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label>Employee (optional)<input value={employee} onChange={(event) => setEmployee(event.target.value)} placeholder="stacy" /></label>
      </div>
      <label>Request<textarea value={text} onChange={(event) => setText(event.target.value)} rows={3} placeholder="Stacy gets $100 extra this week" /></label>
      {type === "tow_sheet" && <label>Photos or PDFs<input name="files" type="file" accept="image/*,.pdf,application/pdf" multiple /></label>}
      <button type="submit">Submit request</button>
      {message && <div className="payroll-warning">{message}</div>}
    </form>
    {requests.map((item) => <article className="payroll-wide-card" key={String(item.id)}>
      <div className="payroll-card-title"><div><strong>{String(item.type)} · {String(item.status)}</strong><span>{String(item.submitter)} · {String(item.createdAt)}</span></div><b>{String(item.notificationStatus)}</b></div>
      <p>{String(item.text || "")}</p>
      {item.notificationStatus === "failed" && <div className="payroll-warning">Notification failed. {String(item.notificationError || "")} <button type="button" onClick={() => fetch(`/api/payroll/requests/${item.id}/notify`, { method: "POST" }).then(load)}>Retry</button></div>}
      {item.resolutionNote ? <p>Cfo: {String(item.resolutionNote)}</p> : null}
    </article>)}
  </div>;
}

function WeekPicker({ range, weekStartDay, savedAt, locked, payroll, onWeekDate }: { range: { start: string; end: string }; weekStartDay: number; savedAt: string; locked: boolean; payroll: ReturnType<typeof calculateWeek>; onWeekDate: (value: string) => void }) {
  const year = Number(range.start.slice(0, 4));
  const [summaries, setSummaries] = useState<Array<{ weekStart: string; weekEnd: string; locked: boolean; finalized: boolean; saved: boolean; totalCash: number; totalCheck: number; combinedPay: number }>>([]);
  useEffect(() => {
    let cancel = false;
    fetch(`/api/payroll/cash?year=${year}`, { cache: "no-store" }).then((response) => response.json()).then((data) => { if (!cancel) setSummaries(data.weeks || []); }).catch(() => { if (!cancel) setSummaries([]); });
    return () => { cancel = true; };
  }, [year, savedAt]);
  const options = [...new Set([...weekStartsForYear(year, weekStartDay), ...summaries.map((item) => item.weekStart)])].sort();
  const visible = options.filter((start) => start <= range.start);
  function row(start: string) {
    if (start === range.start) return { weekStart: start, weekEnd: range.end, locked, saved: Boolean(savedAt), totalCash: payroll.totalCash, totalCheck: payroll.totalCheck, combinedPay: payroll.combinedPay };
    return summaries.find((item) => item.weekStart === start);
  }
  return <div className="payroll-week-picker no-print">
    <div className="payroll-heading-actions">
      <button type="button" onClick={() => onWeekDate(addDays(range.start, -7))}>Previous week</button>
      <label>Week<select value={range.start} onChange={(event) => onWeekDate(event.target.value)}>{options.map((start) => <option key={start} value={start}>{start}</option>)}</select></label>
      <button type="button" onClick={() => onWeekDate(addDays(range.start, 7))}>Next week</button>
    </div>
    <h3 className="payroll-section-title">Past weeks</h3>
    <div className="payroll-week-table">
      <div className="payroll-week-head"><span>Week</span><span>Status</span><span>Check pay</span><span>Cash pay</span><span>Combined</span></div>
      {visible.slice(-12).map((start) => {
        const item = row(start);
        const status = !item || item.saved === false ? "Not saved" : item.locked ? "Locked" : "Open";
        return <button type="button" key={start} className={start === range.start ? "active" : ""} onClick={() => onWeekDate(start)}>
          <span>{item ? `${item.weekStart} – ${item.weekEnd}` : start}</span>
          <span>{status}</span>
          <span>{item ? money.format(item.totalCheck) : "—"}</span>
          <span>{item ? money.format(item.totalCash) : "—"}</span>
          <span>{item ? money.format(item.combinedPay) : "—"}</span>
        </button>;
      })}
    </div>
  </div>;
}

function CashYear({ onOpenWeek }: { onOpenWeek: (weekStart: string) => void }) {
  const [year, setYear] = useState(new Date().getFullYear());
  const [report, setReport] = useState<{ weeks: Array<{ weekStart: string; weekEnd: string; totalCash: number; totalCheck: number; combinedPay: number; locked: boolean }>; ytd: Array<{ id: string; name: string; cashPay: number }> }>({ weeks: [], ytd: [] });
  useEffect(() => {
    let cancel = false;
    fetch(`/api/payroll/cash?year=${year}`, { cache: "no-store" }).then((response) => response.json()).then((data) => { if (!cancel) setReport({ weeks: data.weeks || [], ytd: data.ytd || [] }); }).catch(() => { if (!cancel) setReport({ weeks: [], ytd: [] }); });
    return () => { cancel = true; };
  }, [year]);
  return <div>
    <div className="payroll-heading-actions no-print">
      <label>Year<input type="number" value={year} onChange={(event) => setYear(Number(event.target.value) || year)} /></label>
      <a href={`/api/payroll/cash?year=${year}&format=csv`}>Download CSV</a>
    </div>
    <h3 className="payroll-section-title">YTD cash paid</h3>
    <p>Cash across saved weeks in {year}. The $500 default is included on each saved week unless that week types a different amount. Stacy and Andrew stay at $0 until a cash amount is entered.</p>
    {report.ytd.map((person) => <article className="payroll-wide-card" key={person.id}><div className="payroll-card-title"><strong>{person.name}</strong><b>{money.format(person.cashPay)}</b></div></article>)}
    <h3 className="payroll-section-title">Weeks</h3>
    {report.weeks.map((week) => <button type="button" className="payroll-wide-card payroll-week-open" key={week.weekStart} onClick={() => onOpenWeek(week.weekStart)}>
      <div className="payroll-card-title"><div><strong>{week.weekStart} – {week.weekEnd}</strong><span>{week.locked ? "Locked" : "Open"}</span></div><b>{money.format(week.combinedPay)}</b></div>
      <div className="payroll-result-row"><span>Check <b>{money.format(week.totalCheck)}</b></span><span>Cash <b>{money.format(week.totalCash)}</b></span></div>
    </button>)}
  </div>;
}

function Report() {
  const over = overpaymentReport(history.techs);
  const backtest = towBacktest(history.tows);
  return <div>
    <h3 className="payroll-section-title">Paid above the earned tier</h3>
    <p>Each past week is recomputed at the highest tier the billed hours reached. The sheet often paid a higher tier, especially for Beau. Those bumps are not the rule.</p>
    {over.map((person) => <article className="payroll-wide-card" key={person.sheet}><div className="payroll-card-title"><strong>{person.name}</strong><b>{money.format(person.total)}</b></div><div className="payroll-result-row">{person.weeks.slice(0, 8).map((week) => <span key={week.week}>{week.week} {week.hours}h paid {money.format(week.paidRate)} earned {money.format(week.earnedRate)} <b>{money.format(week.dollars)}</b></span>)}</div></article>)}
    <h3 className="payroll-section-title">Tow history back-test</h3>
    <p>{backtest.conclusion}</p>
    <p>{backtest.exclusionNote}</p>
    {backtest.textCells.length > 0 && <div className="payroll-warning">Text in a number field: {backtest.textCells.join("; ")}</div>}
    {backtest.sumMismatches.length > 0 && <div className="payroll-warning">Sum mismatches: {backtest.sumMismatches.join("; ")}</div>}
  </div>;
}

function SettingsForm({ settings, pinSource, onChange, onSave }: { settings: PayrollSettings; pinSource: "secret" | "stored" | "create"; onChange: (settings: PayrollSettings) => void; onSave: () => void }) {
  function patch(next: Partial<PayrollSettings>) { onChange({ ...settings, ...next }); }
  return <div className="no-print">
    <article className="payroll-wide-card">
      <h3 className="payroll-section-title">Week and business hours</h3>
      <p>Tier rule is {settings.tierRule}: the highest rung the billed hours reach. The 6-month average is only the PTO rate.</p>
      <div className="payroll-input-grid">
        <label>Week starts<select value={settings.weekStartDay} onChange={(event) => patch({ weekStartDay: Number(event.target.value) })}>{DAY.map((name, index) => <option value={index} key={name}>{name}</option>)}</select></label>
        <label>Sheet due<select value={settings.sheetDueDay} onChange={(event) => patch({ sheetDueDay: Number(event.target.value) })}>{DAY.map((name, index) => <option value={index} key={name}>{name}</option>)}</select></label>
        <label>Business start<input value={formatClock(settings.businessHours.startMinute)} onChange={(event) => { const minute = parseClock(event.target.value); if (minute != null) patch({ businessHours: { ...settings.businessHours, startMinute: minute } }); }} /></label>
        <label>Business end<input value={formatClock(settings.businessHours.endMinute)} onChange={(event) => { const minute = parseClock(event.target.value); if (minute != null) patch({ businessHours: { ...settings.businessHours, endMinute: minute } }); }} /></label>
      </div>
      <label><input type="checkbox" checked={settings.holidayCountsAsOnCall} onChange={(event) => patch({ holidayCountsAsOnCall: event.target.checked })} /> Shop holidays count as on-call all day</label>
      <label><input type="checkbox" checked={settings.manager.subtractPartsCost} onChange={(event) => patch({ manager: { ...settings.manager, subtractPartsCost: event.target.checked } })} /> Subtract Tekmetric parts cost from manager profit. Fees are never subtracted.</label>
    </article>
    <article className="payroll-wide-card">
      <h3 className="payroll-section-title">Shop holidays</h3>
      {settings.holidays.map((holiday, index) => <div className="payroll-input-grid" key={`${holiday.date}-${index}`}>
        <label>Date<input type="date" value={holiday.date} onChange={(event) => patch({ holidays: settings.holidays.map((item, itemIndex) => itemIndex === index ? { ...item, date: event.target.value } : item) })} /></label>
        <label>Name<input value={holiday.name} onChange={(event) => patch({ holidays: settings.holidays.map((item, itemIndex) => itemIndex === index ? { ...item, name: event.target.value } : item) })} /></label>
        <button type="button" onClick={() => patch({ holidays: settings.holidays.filter((_, itemIndex) => itemIndex !== index) })}>Remove</button>
      </div>)}
      <button type="button" onClick={() => patch({ holidays: [...settings.holidays, { date: centralCalendarDay(), name: "Holiday", note: "" } satisfies Holiday] })}>Add holiday</button>
    </article>
    <article className="payroll-wide-card">
      <h3 className="payroll-section-title">Tow drivers</h3>
      <p>Excluded from the commission base: {settings.excludedCategories.map((category) => category.name).join(", ")}.</p>
      {settings.drivers.map((driver, index) => <div className="payroll-input-grid" key={driver.id}>
        <strong>{driver.name}</strong>
        <label>Commission %<input type="number" step="0.1" value={driver.commissionPercent * 100} onChange={(event) => patch({ drivers: settings.drivers.map((item, itemIndex) => itemIndex === index ? { ...item, commissionPercent: Number(event.target.value) / 100 } : item) })} /></label>
        <label>No-call night $<input type="number" step="1" value={driver.noCallNightAmount} onChange={(event) => patch({ drivers: settings.drivers.map((item, itemIndex) => itemIndex === index ? { ...item, noCallNightAmount: Number(event.target.value) } : item) })} /></label>
      </div>)}
    </article>
    <article className="payroll-wide-card">
      <h3 className="payroll-section-title">Access</h3>
      {pinSource === "stored" && <ChangePin />}
      <CfoConnect />
    </article>
    <article className="payroll-wide-card">
      <h3 className="payroll-section-title">Technicians</h3>
      {settings.technicians.filter((tech) => tech.active).map((tech) => <div key={tech.id}>
        <div className="payroll-result-row">
          <span>{tech.name}</span>
          <label>Pay<select value={tech.payStyle} onChange={(event) => { const payStyle = event.target.value === "salary_hourly" || event.target.value === "fixed_weekly" || event.target.value === "straight" ? event.target.value : "ladder"; patch({ technicians: settings.technicians.map((item) => item.id === tech.id ? { ...item, payStyle } : item) }); }}><option value="ladder">Tier</option><option value="salary_hourly">Salary plus hourly</option><option value="fixed_weekly">Fixed weekly</option></select></label>
          <label>Guaranteed base<input type="checkbox" checked={tech.guaranteedBase} onChange={(event) => patch({ technicians: settings.technicians.map((item) => item.id === tech.id ? { ...item, guaranteedBase: event.target.checked } : item) })} /></label>
          <label>Base kind<select value={tech.baseKind} onChange={(event) => patch({ technicians: settings.technicians.map((item) => item.id === tech.id ? { ...item, baseKind: event.target.value as typeof tech.baseKind } : item) })}><option value="none">None</option><option value="fixed">Fixed</option><option value="hourly">Hourly</option></select></label>
          <label>Base $<input type="number" value={tech.baseAmount} onChange={(event) => patch({ technicians: settings.technicians.map((item) => item.id === tech.id ? { ...item, baseAmount: Number(event.target.value) } : item) })} /></label>
          <label>Base rate<input type="number" step="0.01" value={tech.baseRate} onChange={(event) => patch({ technicians: settings.technicians.map((item) => item.id === tech.id ? { ...item, baseRate: Number(event.target.value) } : item) })} /></label>
          <label>QB base<select value={tech.qbBaseStyle} onChange={(event) => patch({ technicians: settings.technicians.map((item) => item.id === tech.id ? { ...item, qbBaseStyle: event.target.value === "weekly" ? "weekly" : "hourly" } : item) })}><option value="hourly">Hourly</option><option value="weekly">Weekly salary</option></select></label>
          {tech.qbBaseStyle === "weekly"
            ? <label>QB weekly base<input type="number" step="0.01" value={tech.qbWeeklyBase} onChange={(event) => patch({ technicians: settings.technicians.map((item) => item.id === tech.id ? { ...item, qbWeeklyBase: Number(event.target.value) } : item) })} /></label>
            : <label>QB base hourly<input type="number" step="0.01" value={tech.baseHourlyRate} onChange={(event) => patch({ technicians: settings.technicians.map((item) => item.id === tech.id ? { ...item, baseHourlyRate: Number(event.target.value) } : item) })} /></label>}
          {tech.payStyle === "salary_hourly" && <label>Salary<input type="number" step="0.01" value={tech.salaryAmount} onChange={(event) => patch({ technicians: settings.technicians.map((item) => item.id === tech.id ? { ...item, salaryAmount: Number(event.target.value) } : item) })} /></label>}
          {tech.payStyle === "salary_hourly" && <label>Hourly rate<input type="number" step="0.01" value={tech.straightRate} onChange={(event) => patch({ technicians: settings.technicians.map((item) => item.id === tech.id ? { ...item, straightRate: Number(event.target.value) } : item) })} /></label>}
          {tech.payStyle === "fixed_weekly" && <label>Salary<input type="number" step="0.01" value={tech.salaryAmount} onChange={(event) => patch({ technicians: settings.technicians.map((item) => item.id === tech.id ? { ...item, salaryAmount: Number(event.target.value) } : item) })} /></label>}
          {tech.payStyle === "fixed_weekly" && <label>Billed-hours line<input type="number" step="0.01" value={tech.fixedBilledLine} onChange={(event) => patch({ technicians: settings.technicians.map((item) => item.id === tech.id ? { ...item, fixedBilledLine: Number(event.target.value) } : item) })} /></label>}
          {tech.payStyle === "fixed_weekly" && <label>Reimbursement<input type="number" step="0.01" value={tech.fixedReimbursement} onChange={(event) => patch({ technicians: settings.technicians.map((item) => item.id === tech.id ? { ...item, fixedReimbursement: Number(event.target.value) } : item) })} /></label>}
          <label>QuickBooks name<input value={tech.qbName} onChange={(event) => patch({ technicians: settings.technicians.map((item) => item.id === tech.id ? { ...item, qbName: event.target.value } : item) })} /></label>
          <label>Default cash pay<input type="number" step="0.01" value={tech.defaultCashPay} onChange={(event) => patch({ technicians: settings.technicians.map((item) => item.id === tech.id ? { ...item, defaultCashPay: Number(event.target.value) || 0 } : item) })} /></label>
          <label>Cash Needed above<input type="number" step="0.01" value={tech.cashNeededThreshold ?? ""} placeholder="No flag" onChange={(event) => patch({ technicians: settings.technicians.map((item) => item.id === tech.id ? { ...item, cashNeededThreshold: event.target.value === "" ? null : Number(event.target.value) } : item) })} /></label>
          <label>Cash<select value={tech.cashMode} onChange={(event) => patch({ technicians: settings.technicians.map((item) => item.id === tech.id ? { ...item, cashMode: event.target.value === "addition" ? "addition" : "split" } : item) })}><option value="split">Split out of total pay</option><option value="addition">Cash is in addition to QB check</option></select></label>
        </div>
        <label>Ladder, one rung per line as hours=rate<textarea key={tech.tiers.map((tier) => `${tier.hours}:${tier.rate}`).join("|")} rows={4} defaultValue={tech.tiers.map((tier) => `${tier.hours}=${tier.rate}`).join("\n")} onBlur={(event) => patch({ technicians: settings.technicians.map((item) => item.id === tech.id ? { ...item, tiers: event.target.value.split("\n").map((line) => { const [hours, rate] = line.split("="); return { hours: Number(hours), rate: Number(rate) }; }).filter((tier) => Number.isFinite(tier.hours) && Number.isFinite(tier.rate)) } : item) })} /></label>
      </div>)}
      <div className="payroll-input-grid">
        <label>Writer commission %<input type="number" step="0.1" value={settings.writers.commissionPercent} onChange={(event) => patch({ writers: { ...settings.writers, commissionPercent: Number(event.target.value) } })} /></label>
        <label>Default combined base salaries<input type="number" step="0.01" value={settings.writers.baseSalaries} onChange={(event) => patch({ writers: { ...settings.writers, baseSalaries: Number(event.target.value) } })} /></label>
      </div>
      {settings.writers.people.map((person, index) => <div className="payroll-input-grid" key={person.id}>
        <strong>{person.name}</strong>
        <label>Hire date<input type="date" value={person.hireDate} onChange={(event) => patch({ writers: { ...settings.writers, people: settings.writers.people.map((item, itemIndex) => itemIndex === index ? { ...item, hireDate: event.target.value } : item) } })} /></label>
        <label>Years of experience<input type="number" min="0" step="1" value={person.experienceYears ?? ""} placeholder="Use hire date" onChange={(event) => patch({ writers: { ...settings.writers, people: settings.writers.people.map((item, itemIndex) => itemIndex === index ? { ...item, experienceYears: event.target.value === "" ? null : Number(event.target.value) } : item) } })} /></label>
        <label>Pay<select value={person.payStyle} onChange={(event) => { const payStyle = event.target.value === "hourly" ? "hourly" : "salary"; patch({ writers: { ...settings.writers, people: settings.writers.people.map((item, itemIndex) => itemIndex === index ? { ...item, payStyle } : item) } }); }}><option value="salary">Salary</option><option value="hourly">Hourly</option></select></label>
        <label>Default weekly base<input type="number" step="0.01" value={person.baseSalary} onChange={(event) => patch({ writers: { ...settings.writers, people: settings.writers.people.map((item, itemIndex) => itemIndex === index ? { ...item, baseSalary: Number(event.target.value) } : item) } })} /></label>
        <label><input type="checkbox" checked={person.inPool} onChange={(event) => patch({ writers: { ...settings.writers, people: settings.writers.people.map((item, itemIndex) => itemIndex === index ? { ...item, inPool: event.target.checked } : item) } })} /> Sales in the pool</label>
      </div>)}
      <h3 className="payroll-section-title">Manager chart</h3>
      <p>The rate applies to the whole profit amount. Under $20,000 is 0%. $40,000 and up is 3%.</p>
      {settings.manager.brackets.map((bracket, index) => <div className="payroll-input-grid" key={`${bracket.min}-${index}`}>
        <label>From<input type="number" step="0.01" value={bracket.min} onChange={(event) => patch({ manager: { ...settings.manager, brackets: settings.manager.brackets.map((item, itemIndex) => itemIndex === index ? { ...item, min: Number(event.target.value) } : item) } })} /></label>
        <label>Through<input type="number" step="0.01" value={bracket.max ?? ""} placeholder="no limit" onChange={(event) => patch({ manager: { ...settings.manager, brackets: settings.manager.brackets.map((item, itemIndex) => itemIndex === index ? { ...item, max: event.target.value === "" ? null : Number(event.target.value) } : item) } })} /></label>
        <label>Rate %<input type="number" step="0.01" value={bracket.rate * 100} onChange={(event) => patch({ manager: { ...settings.manager, brackets: settings.manager.brackets.map((item, itemIndex) => itemIndex === index ? { ...item, rate: Number(event.target.value) / 100 } : item) } })} /></label>
        <button type="button" onClick={() => patch({ manager: { ...settings.manager, brackets: settings.manager.brackets.filter((_, itemIndex) => itemIndex !== index) } })}>Remove</button>
      </div>)}
      <button type="button" onClick={() => patch({ manager: { ...settings.manager, brackets: [...settings.manager.brackets, { min: 0, max: null, rate: 0 }] } })}>Add bracket</button>
    </article>
    <button type="button" onClick={onSave}>Save settings</button>
  </div>;
}

function Keypad({ onSubmit }: { onSubmit: (pin: string) => void }) {
  const [digits, setDigits] = useState("");
  return <>
    <p className="payroll-pin-dots">{digits.replace(/./g, "•") || " "}</p>
    <div className="payroll-keypad">
      {["1", "2", "3", "4", "5", "6", "7", "8", "9", "clear", "0", "ok"].map((key) => <button type="button" key={key} onClick={() => {
        if (key === "clear") { setDigits(""); return; }
        if (key === "ok") { onSubmit(digits); setDigits(""); return; }
        setDigits(`${digits}${key}`.slice(0, 8));
      }}>{key === "ok" ? "Enter" : key === "clear" ? "Clear" : key}</button>)}
    </div>
  </>;
}

function PinGate({ state, message, firstPin, onUnlocked, onMessage, onRetry, onStartCreate }: { state: "loading" | "create" | "enter" | "error"; message: string; firstPin: string; onUnlocked: () => void; onMessage: (value: string) => void; onRetry: () => void; onStartCreate: (pin: string) => void }) {
  const [first, setFirst] = useState(firstPin);
  async function submit(pin: string) {
    if (state === "create") {
      const chosen = first || firstPin;
      if (pin.length < 4) { onMessage("Use 4 to 8 digits."); return; }
      if (!chosen) { setFirst(pin); onMessage("Enter the same PIN again."); return; }
      let response: Response;
      try {
        response = await fetch("/api/payroll/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "create", pin: chosen, confirm: pin }) });
      } catch (error) {
        setFirst("");
        onMessage(error instanceof Error && error.message ? error.message : "Could not save the PIN.");
        return;
      }
      const raw = await response.text();
      if (response.ok) { onUnlocked(); return; }
      setFirst("");
      onMessage(pinSaveError(response.status, raw));
      return;
    }
    const response = await fetch("/api/payroll/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pin }) });
    const data = await response.json().catch(() => null);
    if (response.ok) { onUnlocked(); return; }
    if (response.status === 409 && data?.source === "create") { onStartCreate(pin.length >= 4 ? pin : ""); return; }
    onMessage(data?.error || "Incorrect PIN.");
  }
  return <section className="payroll-lock"><div className="payroll-lock-card">
    <div className="login-mark">#</div>
    <p className="eyebrow">PAYROLL</p>
    <h2>{state === "create" ? "Create your payroll PIN" : state === "enter" ? "Enter payroll PIN" : "Payroll"}</h2>
    {state === "loading" && <p>Checking access.</p>}
    {state === "error" && <>
      <p>{message || "Could not check the payroll PIN."}</p>
      <button type="button" onClick={onRetry}>Retry</button>
    </>}
    {state === "create" && <p>{(first || firstPin) ? "Enter the same PIN again." : "Choose 4 to 8 digits. This PIN is saved for this shop."}</p>}
    {(state === "create" || state === "enter") && <Keypad onSubmit={(pin) => void submit(pin)} />}
    {state !== "error" && message && <div className="login-error">{message}</div>}
  </div></section>;
}

function ChangePin() {
  const [step, setStep] = useState<"current" | "next" | "confirm">("current");
  const [current, setCurrent] = useState("");
  const [nextPin, setNextPin] = useState("");
  const [message, setMessage] = useState("");
  async function submit(pin: string) {
    if (pin.length < 4) { setMessage("Use 4 to 8 digits."); return; }
    if (step === "current") { setCurrent(pin); setStep("next"); setMessage("Enter the new PIN."); return; }
    if (step === "next") { setNextPin(pin); setStep("confirm"); setMessage("Enter the new PIN again."); return; }
    const response = await fetch("/api/payroll/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "change", current, pin: nextPin, confirm: pin }) });
    const data = await response.json();
    if (!response.ok) { setStep("current"); setCurrent(""); setNextPin(""); setMessage(data.error || "Could not change the PIN."); return; }
    setStep("current"); setCurrent(""); setNextPin(""); setMessage("PIN changed.");
  }
  return <div>
    <h3 className="payroll-section-title">Change PIN</h3>
    <p>{step === "current" ? "Enter the current PIN." : step === "next" ? "Enter the new PIN." : "Enter the new PIN again."}</p>
    <Keypad onSubmit={(pin) => void submit(pin)} />
    {message && <p>{message}</p>}
  </div>;
}

function CfoConnect() {
  const [connected, setConnected] = useState(false);
  const [key, setKey] = useState("");
  const [message, setMessage] = useState("");
  useEffect(() => { fetch("/api/payroll/bot-key", { cache: "no-store" }).then((response) => response.json()).then((data) => setConnected(Boolean(data.connected))).catch(() => setMessage("Could not check the Cfo key.")); }, []);
  async function generate() {
    const response = await fetch("/api/payroll/bot-key", { method: "POST" });
    const data = await response.json();
    if (!response.ok) { setMessage(data.error || "Could not create a key."); return; }
    setKey(data.key || "");
    setConnected(true);
    setMessage(data.replaced ? "The previous key no longer works." : "");
  }
  return <div>
    <h3 className="payroll-section-title">Cfo</h3>
    <button type="button" onClick={() => void generate()}>{connected ? "Regenerate" : "Connect Cfo"}</button>
    {key && <div>
      <p>Paste this into Cfo</p>
      <code>{key}</code>
      <button type="button" onClick={() => void navigator.clipboard.writeText(key)}>Copy</button>
    </div>}
    {message && <p>{message}</p>}
  </div>;
}
