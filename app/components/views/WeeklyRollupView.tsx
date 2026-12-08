"use client";

import { useDashboard } from "@/app/dashboard-context";
import { money, moneyExact } from "@/app/lib/format";
import type { RollupPerson, WeeklyRollupModel } from "@/app/lib/weekly-rollup";
import GpBand from "../GpBand";

function hoursText(value: number | null) {
  return value == null ? "Unavailable" : value.toFixed(2);
}

function PersonTable({
  people,
  hoursLabel,
}: {
  people: RollupPerson[];
  hoursLabel: string;
}) {
  if (!people.length) {
    return <div className="empty-leads"><strong>No rows</strong><p>This report did not include anyone for the week.</p></div>;
  }
  return (
    <table className="rollup-table">
      <thead>
        <tr>
          <th>Name</th>
          <th>GP/hr</th>
          <th>{hoursLabel}</th>
          <th>Posted ROs</th>
        </tr>
      </thead>
      <tbody>
        {people.map((person) => (
          <tr key={person.name}>
            <td>{person.name}</td>
            <td>{person.gpPerHour == null ? "Unavailable" : <GpBand value={person.gpPerHour} zeroIsMissing={false} />}</td>
            <td>{hoursText(person.hours)}</td>
            <td>{person.tickets || "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function shopLine(model: WeeklyRollupModel) {
  if (model.shop.gpPerHour == null) return "Shop GP/hr is unavailable. The weekly End of Day snapshot has no hours sold.";
  return `${moneyExact.format(model.shop.gpPerHour)} per hour on ${money.format(model.shop.grossProfit ?? 0)} gross profit and ${(model.shop.hoursSold ?? 0).toFixed(2)} hours sold.`;
}

export default function WeeklyRollupView() {
  const { weeklyRollup } = useDashboard() as { weeklyRollup: WeeklyRollupModel };
  const model = weeklyRollup;
  const progressWidth = model.breakEven.progress == null
    ? 0
    : Math.max(0, Math.min(model.breakEven.progress, 1)) * 100;
  return (
    <section className="writers-page weekly-rollup">
      <div className="page-heading">
        <div>
          <p className="panel-kicker">WEDNESDAY–TUESDAY · STORED TEKMETRIC ONLY</p>
          <h2>Weekly roll-up</h2>
          <p>GP/hr, billed hours, daily sales, and overhead progress from the snapshots already in the dashboard. A missing day or person stays blank.</p>
        </div>
        <div className="lead-summary">
          <strong>{model.shop.weekLabel ? "Live" : "—"}</strong>
          <span>{model.shop.weekLabel || "No weekly snapshot"}</span>
          <small>Goal Miss {model.writers.weekLabel || "not stored"}</small>
        </div>
      </div>

      <div className="goal-week-strip">
        <article>
          <small>Shop GP/hr</small>
          <strong>{model.shop.gpPerHour == null ? "—" : moneyExact.format(model.shop.gpPerHour)}</strong>
          <span>{shopLine(model)}</span>
          <GpBand value={model.shop.gpPerHour} zeroIsMissing={false} />
        </article>
        <article>
          <small>Week sales</small>
          <strong>{model.shop.sales == null ? "—" : money.format(model.shop.sales)}</strong>
          <span>{model.shop.grossProfit == null ? "Gross profit unavailable" : `${money.format(model.shop.grossProfit)} gross profit`}</span>
        </article>
        <article className={model.daily.todaySales == null ? "" : model.daily.todaySales >= model.daily.target ? "" : "danger"}>
          <small>Today vs {money.format(model.daily.target)}</small>
          <strong>{model.daily.todaySales == null ? "—" : money.format(model.daily.todaySales)}</strong>
          <span>{model.daily.todaySales == null ? "Today's End of Day snapshot is not stored." : model.daily.todaySales >= model.daily.target ? "Daily sales target met" : `${money.format(model.daily.target - model.daily.todaySales)} under the daily target`}</span>
        </article>
        <article>
          <small>Overhead progress</small>
          <strong>{model.breakEven.progress == null ? "—" : `${Math.round(model.breakEven.progress * 100)}%`}</strong>
          <span>{model.breakEven.storedGrossProfit == null ? "No stored daily gross profit" : `${money.format(model.breakEven.storedGrossProfit)} of ${money.format(model.breakEven.overhead)}`}</span>
        </article>
      </div>

      <div className="audit-note">
        <strong>Shop week {model.shop.weekLabel || "unavailable"}</strong>
        <span>{model.writers.note} {model.techs.note}</span>
      </div>

      <h3 className="rollup-heading">Service writers</h3>
      <p className="rollup-source">{model.writers.available ? `Goal Miss week ${model.writers.weekLabel}. GP/hr is posted gross profit divided by posted hours.` : model.writers.note}</p>
      {model.writers.available ? <PersonTable people={model.writers.people} hoursLabel="Posted hours" /> : null}
      {model.writers.available && model.writers.incompleteTickets > 0 && (
        <p className="rollup-source">{model.writers.incompleteTickets} posted RO{model.writers.incompleteTickets === 1 ? "" : "s"} had no hours, so they are left out of GP/hr.</p>
      )}

      <h3 className="rollup-heading">Technicians</h3>
      <p className="rollup-source">{model.techs.note}</p>
      {model.techs.hoursAvailable || model.techs.people.length ? <PersonTable people={model.techs.people} hoursLabel="Billed hours" /> : (
        <div className="empty-leads"><strong>Technician hours unavailable</strong><p>The Technician Hours report has not been stored for this week.</p></div>
      )}

      <h3 className="rollup-heading">Daily sales</h3>
      <p className="rollup-source">{model.daily.note} Target {money.format(model.daily.target)} a day. The $60,000 weekly sales goal is unchanged.</p>
      {model.daily.days.length ? (
        <div className="rollup-days">
          {model.daily.days.map((day) => (
            <div className={`rollup-day ${day.met ? "met" : "short"}`} key={day.date}>
              <span>{day.date}{day.date === model.daily.today ? " · today" : ""}</span>
              <strong>{money.format(day.sales)}</strong>
              <em>{day.met ? "at or over target" : `${money.format(Math.abs(day.versusTarget))} under`}</em>
            </div>
          ))}
        </div>
      ) : <div className="empty-leads"><strong>No daily snapshots this month</strong><p>Sales will show here after the reader stores an End of Day day.</p></div>}

      <h3 className="rollup-heading">Break-even</h3>
      <p className="rollup-source">
        Monthly overhead is {money.format(model.breakEven.overhead)}. The marker is calendar day {model.breakEven.markerDay}. Today is day {model.breakEven.calendarDay}.
        {" "}Progress is stored daily gross profit, because overhead is covered by gross profit. {model.breakEven.note}
        {model.breakEven.confirmed ? " Stored gross profit covers overhead through today." : ""}
        {model.breakEven.storedCoversOverhead && !model.breakEven.confirmed ? " The stored days alone meet the overhead figure; missing days are still blank, so this is not a confirmed break-even." : ""}
      </p>
      <div className="team-progress rollup-progress" aria-hidden="true">
        <i style={{ width: `${progressWidth}%` }} />
      </div>
      <div className="month-days" aria-label="Calendar days and the break-even marker">
        {model.breakEven.calendar.map((day) => (
          <span
            className={`month-day ${day.status}${day.isMarker ? " marker" : ""}${day.isToday ? " today" : ""}`}
            key={day.date}
            title={day.status === "stored" ? `${day.date}: ${money.format(day.sales ?? 0)} sales, ${money.format(day.grossProfit ?? 0)} GP` : day.status === "missing" ? `${day.date}: no snapshot` : `${day.date}: not yet`}
          >
            {day.dayNumber}
          </span>
        ))}
      </div>
      <p className="break-even-marker">Day {model.breakEven.markerDay} is the break-even marker. Highlighted days have a stored snapshot. Blank days were not estimated.</p>
    </section>
  );
}
