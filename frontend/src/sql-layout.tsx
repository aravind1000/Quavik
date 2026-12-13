import { useId } from "react";
import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";

export function SqlLearningPackCard() {
  const titleId = useId();
  return (
    <section className="sql-pack-card" aria-labelledby={titleId}>
      <span className="sql-pack-label">Engineering practice</span>
      <h2 id={titleId}>Go beyond the query.</h2>
      <p>
        Investigate original Incident Labs and explain the tradeoffs behind your
        fix.
      </p>
      <Link to="/pricing">
        Explore learning packs
        <ArrowRight size={13} aria-hidden="true" />
      </Link>
    </section>
  );
}
