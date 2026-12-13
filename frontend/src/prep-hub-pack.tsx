import { useId } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, FlaskConical } from "lucide-react";

export function PrepHubPackCard() {
  const titleId = useId();
  return (
    <section
      className="lr-prep-recommendation lr-prep-pack-card"
      aria-labelledby={titleId}
    >
      <header className="lr-prep-eyebrow">
        <FlaskConical size={14} aria-hidden="true" />
        Engineering practice
      </header>
      <h3 id={titleId}>Go deeper with Incident Labs</h3>
      <p>
        Follow fictional evidence, investigate a bug and explain the tradeoffs
        behind your fix.
      </p>
      <Link to="/pricing">
        View plans
        <ArrowUpRight size={13} aria-hidden="true" />
      </Link>
    </section>
  );
}
