import { Link } from "react-router-dom";
import { Archive, ArrowRight } from "lucide-react";
import { useSession } from "./ui";

export function RetiredFeature({ title }: { title: string }) {
  const { user } = useSession();
  return (
    <section
      className="panel state retired-feature"
      aria-label="Retired feature"
    >
      <Archive size={30} aria-hidden="true" />
      <h1>{title} has been retired</h1>
      <p>
        This section is no longer part of Quavik. Existing saved records have
        not been deleted. Your private data remains available through your
        account data export.
      </p>
      <div className="actions">
        <Link className="button primary" to="/interview">
          Open Interview Studio <ArrowRight size={15} />
        </Link>
        <Link className="button" to="/dsa">
          Explore practice
        </Link>
        <Link
          to={
            user
              ? "/settings#learning-data"
              : "/login?next=%2Fsettings%23learning-data"
          }
        >
          {user ? "Export your account data" : "Sign in to export your data"}
        </Link>
      </div>
    </section>
  );
}
