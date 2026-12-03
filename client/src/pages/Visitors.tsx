import { useEffect, useState } from "react";
import { fetchVisits, type VisitSummary } from "../lib/api";

function pageName(path: string): string {
  if (path === "/") return "Home";
  return path.replace(/^\//, "");
}

function when(iso: string): string {
  return new Date(iso).toLocaleString("en-NZ", {
    timeZone: "Pacific/Auckland",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

export default function VisitorsCard() {
  const [summary, setSummary] = useState<VisitSummary | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    fetchVisits().then(setSummary).catch((err: Error) => setError(err.message));
  }, []);

  return (
    <section className="card visitors-card">
      <h2>Visitors</h2>
      <p className="hint">Page opens by other people. Your own visits, and automated scanners, are left out.</p>
      {error ? <p className="error">{error}</p> : null}
      {!summary ? <p>Loading…</p> : (
        <>
          <dl className="visit-stats">
            <div>
              <dt>Opens</dt>
              <dd>{summary.opens}</dd>
            </div>
            <div>
              <dt>People</dt>
              <dd>{summary.people}</dd>
            </div>
            <div>
              <dt>Your opens</dt>
              <dd>{summary.yours}</dd>
            </div>
            <div>
              <dt>Scanners ignored</dt>
              <dd>{summary.scanners}</dd>
            </div>
          </dl>
          <p className="hint">
            {summary.since
              ? `Counting since ${when(summary.since)}. A refresh of the same page within 30 minutes counts once.`
              : "No visits recorded yet. Counting starts from the next time someone opens the site."}
          </p>
          {summary.pages.length ? (
            <table className="visit-pages">
              <thead>
                <tr><th>Page</th><th>Opens</th></tr>
              </thead>
              <tbody>
                {summary.pages.map((page) => (
                  <tr key={page.path}>
                    <td>{pageName(page.path)}</td>
                    <td>{page.opens}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
          {summary.recent.length ? (
            <ul className="visit-recent">
              {summary.recent.map((visit) => (
                <li key={`${visit.at}-${visit.path}`}>
                  <span>{when(visit.at)}</span>
                  <span>{pageName(visit.path)}</span>
                  <span>{[visit.browser, visit.country].filter(Boolean).join(" · ")}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
    </section>
  );
}
