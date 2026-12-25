import type { JourneyRoute } from "@/lib/journey-types";

const dateParts = (value: string) => {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric"
  }).formatToParts(new Date(value));
  return {
    day: parts.find(p => p.type === "day")!.value,
    month: parts.find(p => p.type === "month")!.value,
    year: parts.find(p => p.type === "year")!.value
  };
};

export function compactJourneyDates(departure: string, arrival: string) {
  if (!Number.isFinite(Date.parse(departure)) || !Number.isFinite(Date.parse(arrival))) return "—";
  const start = dateParts(departure), end = dateParts(arrival);
  if (start.year === end.year && start.month === end.month) {
    return start.day === end.day
      ? `${start.day} ${start.month} ${start.year}`
      : `${start.day}–${end.day} ${end.month} ${end.year}`;
  }
  return start.year === end.year
    ? `${start.day} ${start.month} – ${end.day} ${end.month} ${end.year}`
    : `${start.day} ${start.month} ${start.year} – ${end.day} ${end.month} ${end.year}`;
}

function duration(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  const minutes = Math.round(seconds / 60);
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export function summarizeJourney(routes: JourneyRoute[]) {
  if (!routes.length) return null;
  const distanceKm = routes.reduce((sum, route) => sum + route.distanceKm, 0);
  const drivingSeconds = routes.reduce((sum, route) => sum + route.drivingSeconds, 0);
  // Use the combined driving time, not an arithmetic mean of the leg speeds
  // or elapsed trip time. This is a route estimate, not a recommended speed.
  const averageSpeed = routes.every(r => Number.isFinite(r.distanceKm) && r.distanceKm >= 0 &&
    Number.isFinite(r.drivingSeconds) && r.drivingSeconds >= 0) &&
    drivingSeconds > 0 ? distanceKm / (drivingSeconds / 3600) : null;
  const departure = routes[0].departure, arrival = routes[routes.length - 1].arrival;
  return {
    distanceKm, drivingSeconds, averageSpeed,
    elapsedSeconds: (Date.parse(arrival) - Date.parse(departure)) / 1000,
    dates: compactJourneyDates(departure, arrival)
  };
}

export default function JourneyMetrics({ routes, fullJourney }: {
  routes: JourneyRoute[]; fullJourney: boolean;
}) {
  const summary = summarizeJourney(routes);
  if (!summary) return null;
  return <div className="journey-summary">
    <p className="journey-summary-dates">{summary.dates} · IST</p>
    <dl className="journey-summary-grid">
      <div><dt>{fullJourney ? "Round-trip distance" : "Distance"}</dt><dd>{Number.isFinite(summary.distanceKm) ? summary.distanceKm.toFixed(1) + " km" : "—"}</dd></div>
      <div><dt>Driving time</dt><dd>{duration(summary.drivingSeconds)}</dd></div>
      <div><dt>Est. average driving speed</dt><dd>{summary.averageSpeed === null || !Number.isFinite(summary.averageSpeed) ? "—" : Math.round(summary.averageSpeed) + " km/h"}</dd></div>
      <div><dt>{fullJourney ? "Trip duration incl. destination stay" : "Journey duration incl. planned stops"}</dt><dd>{duration(summary.elapsedSeconds)}</dd></div>
    </dl>
    <small className="journey-summary-note">Original route estimates. Average speed excludes stops and stays; it is not a recommended driving speed. Suggested breaks are not included in the summary.</small>
  </div>;
}
