import { useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  Building2,
  ChevronLeft,
  ChevronRight,
  Layers3,
  LockKeyhole,
  Search,
} from "lucide-react";
import type { DsaOverview, PracticeSubject } from "./dsa-types";
import { companyRailPage, dsaProgressSummary } from "./dsa-layout-model";

export function DsaProgressPanel({
  data,
  authenticated,
  subject = "DSA",
}: {
  data?: DsaOverview;
  authenticated: boolean;
  subject?: PracticeSubject;
}) {
  const progress = dsaProgressSummary(data?.counts, authenticated);
  return (
    <section
      className="dsa-progress-panel"
      aria-label={subject + " catalogue and progress"}
    >
      <span className="dsa-progress-label">Your progress</span>
      <div className="dsa-progress-card">
        <div className="dsa-progress-total">
          <div>
            <strong>{progress.completed ?? "—"}</strong>
            <span> / {progress.total ?? "—"}</span>
          </div>
          {authenticated && progress.known ? (
            <div
              className="dsa-overall-track"
              role="progressbar"
              aria-label="Your completion"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress.percent ?? undefined}
              aria-valuetext={`${progress.completed} of ${progress.total} complete`}
            >
              <span style={{ width: `${progress.percent}%` }} />
            </div>
          ) : (
            <div className="dsa-overall-track" aria-hidden="true" />
          )}
        </div>
        <dl className="dsa-progress-breakdown">
          {(
            [
              ["Self-marked", progress.selfCompleted],
              ["Verified", progress.verified],
              ["Needs review", progress.review],
            ] as const
          ).map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value ?? "—"}</dd>
            </div>
          ))}
        </dl>
        <div
          className="dsa-library-difficulty"
          aria-label="Library by difficulty"
        >
          <span>
            In the library <b>{data?.counts.total ?? "—"}</b>
          </span>
          {(["Easy", "Medium", "Hard"] as const).map((label) => (
            <span key={label} className={label.toLowerCase()}>
              {label}{" "}
              <b>
                {data?.counts[
                  label.toLowerCase() as "easy" | "medium" | "hard"
                ] ?? "—"}
              </b>
            </span>
          ))}
        </div>
        {!authenticated && (
          <Link className="dsa-progress-signin" to="/login">
            Sign in to track progress <ArrowRight size={12} />
          </Link>
        )}
      </div>
    </section>
  );
}

export function DsaCompanyPanels({
  data,
  pending,
}: {
  data?: DsaOverview;
  pending: boolean;
}) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const companies = companyRailPage(data?.folders, { query, page, size: 12 });
  return (
    <>
      <section
        className="dsa-company-pass"
        aria-labelledby="dsa-company-pass-title"
      >
        <span className="dsa-pass-label">
          {data?.product.title ?? "Quavik Max"}
        </span>
        <div className="dsa-company-pass-intro">
          <h2 id="dsa-company-pass-title">
            Practice with company collections.
          </h2>
          <div className="dsa-pass-art" aria-hidden="true">
            <Building2 size={31} strokeWidth={1.5} />
          </div>
        </div>
        <p>Focus your preparation with admin-curated problem sets.</p>
        <div className="dsa-pass-features">
          <span>
            <Layers3 size={12} /> Curated sets
          </span>
          <span>
            <LockKeyhole size={12} /> Included with Max
          </span>
        </div>
        <Link
          className="dsa-pass-link"
          to={
            data?.companyAccess
              ? "/dsa?view=companies"
              : "/pricing#company-pass"
          }
        >
          {data?.companyAccess ? "Browse your collections" : "View Quavik Max"}
          <ChevronRight size={13} />
        </Link>
      </section>
      <section
        className="dsa-company-directory"
        aria-label="Company collections"
      >
        <div className="dsa-company-directory-heading">
          <h2>Company collections</h2>
          <span>
            {data ? companies.total : "—"}{" "}
            {query
              ? "matched"
              : companies.total === 1
                ? "company"
                : "companies"}
          </span>
        </div>
        <label className="dsa-company-search">
          <Search size={13} />
          <input
            type="search"
            aria-label="Search company collections"
            placeholder="Find a company or collection"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(0);
            }}
          />
        </label>
        <p className="dsa-company-disclaimer">
          Curated practice, not reported interview frequency. Counts show
          collections.
        </p>
        {pending ? (
          <p role="status" className="dsa-directory-empty">
            Loading company collections…
          </p>
        ) : !data ? (
          <p className="dsa-directory-empty">
            Company collections are unavailable. Retry the catalogue request.
          </p>
        ) : !companies.items.length ? (
          <p className="dsa-directory-empty">
            {query
              ? "No matching companies. Try another search."
              : "No company collections published yet."}
          </p>
        ) : (
          <ul className="dsa-company-list">
            {companies.items.map((company) => (
              <li key={company.id}>
                {company.href ? (
                  <Link className="dsa-company-chip" to={company.href}>
                    <span>
                      {company.name}
                      {company.illustrative !== "NONE" && (
                        <small>
                          {company.illustrative === "ALL"
                            ? "Illustrative"
                            : "Includes illustrative sets"}
                        </small>
                      )}
                    </span>
                    <b aria-label={`${company.collectionCount} collections`}>
                      {company.collectionCount}
                    </b>
                    {company.lockedCollectionCount > 0 && (
                      <LockKeyhole
                        size={11}
                        aria-label="Includes pass collections"
                      />
                    )}
                  </Link>
                ) : (
                  <details>
                    <summary className="dsa-company-chip">
                      <span>{company.name}</span>
                      <b>{company.collectionCount}</b>
                      <ChevronRight size={12} />
                    </summary>
                    <ul>
                      {company.folders.map((folder) => (
                        <li key={folder.id}>
                          <Link to={folder.href}>
                            {folder.title}
                            {folder.illustrative && <small>Illustrative</small>}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </li>
            ))}
          </ul>
        )}
        {companies.totalPages > 1 && (
          <nav
            className="dsa-company-pagination"
            aria-label="Company collection pages"
          >
            <button
              type="button"
              aria-label="Previous company page"
              disabled={companies.page === 0}
              onClick={() => setPage(companies.page - 1)}
            >
              <ChevronLeft size={13} />
            </button>
            <span>
              {companies.page + 1} / {companies.totalPages}
            </span>
            <button
              type="button"
              aria-label="Next company page"
              disabled={companies.page + 1 >= companies.totalPages}
              onClick={() => setPage(companies.page + 1)}
            >
              <ChevronRight size={13} />
            </button>
          </nav>
        )}
      </section>
    </>
  );
}
