type Props = {
  loading: boolean;
  discovery: string;
  count: number;
  progress: number | null;
  showComplete: boolean;
  onRefresh: () => void;
};

function ProgressBar({ value }: { value: number }) {
  return (
    <div className="attraction-discovery-meter">
      <div className="attraction-discovery-progress" role="progressbar"
        aria-label="Completed attraction discovery stages"
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}>
        <span aria-hidden="true" style={{ width: `${value}%` }} />
      </div>
      <span className="attraction-discovery-percent" aria-hidden="true">{value}%</span>
    </div>
  );
}

export default function AttractionDiscoveryStatus({ loading, discovery, count, progress, showComplete, onRefresh }: Props) {
  if (discovery === "complete" && showComplete && !loading) {
    return (
      <div className="attraction-discovery">
        <div role="status" className="attraction-discovery-copy">
          <strong>Discovery complete</strong>
          <p>{count > 0 ? `${count} ${count === 1 ? "place" : "places"} found.` : "No named attractions found in this radius."}</p>
        </div>
        <ProgressBar value={100} />
      </div>
    );
  }
  if (loading || discovery === "pending") {
    const title = loading
      ? "Checking nearby attractions…"
      : count > 0
        ? `${count} ${count === 1 ? "place" : "places"} found · looking for more`
        : "Discovering nearby attractions…";
    return (
      <div className="attraction-discovery">
        <div role="status" className="attraction-discovery-copy">
          <strong>{title}</strong>
          <p>{loading
            ? "Checking for previously discovered places."
            : "Our virtual explorer is on the hunt! Results update automatically about every 30 seconds. New locations may take a few minutes."}</p>
        </div>
        {progress !== null || loading ? <ProgressBar value={progress ?? 0} /> :
          <small className="attraction-discovery-copy">Stage progress is temporarily unavailable.</small>}
      </div>
    );
  }

  if (discovery === "waiting" || discovery === "delayed") {
    return (
      <div className="attraction-discovery attraction-discovery-paused">
        <div role="status" className="attraction-discovery-copy">
          <strong>{discovery === "waiting" ? "Discovery is taking longer than expected" : "Discovery is temporarily delayed"}</strong>
          <p>{discovery === "waiting"
            ? "Automatic checks have paused. Check again for the latest places."
            : "Check again later. Any places already found remain available."}</p>
        </div>
        <button className="attraction-discovery-retry" type="button" onClick={onRefresh}>Check for updates</button>
        {progress !== null && <ProgressBar value={progress} />}
      </div>
    );
  }

  return null;
}
