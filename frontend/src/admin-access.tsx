import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, ShieldCheck } from "lucide-react";
import { api } from "./api";
import { BrandMark } from "./brand-mark";
import { Field, FormError, useSession } from "./ui";
import type { User } from "./types";
import "./admin-access.css";

export function AdminAccess() {
  const { user, config } = useSession();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (user?.role === "ADMIN") navigate("/admin", { replace: true });
  }, [user, navigate]);
  return (
    <main className="admin-access">
      <section className="admin-access-intro">
        <Link to="/" className="admin-access-brand">
          <BrandMark />
          {config?.name ?? "Learning studio"}
          <span>STUDIO</span>
        </Link>
        <div>
          <span className="eyebrow">A WORKSPACE FOR WHAT COMES NEXT</span>
          <h1>
            Build the learning
            <br />
            you want to share.
          </h1>
          <p>
            Questions, lessons, investigations and announcements. One publishing
            workspace, with a clear path from first draft to learner experience.
          </p>
        </div>
        <Link to="/dashboard">
          <ArrowLeft size={16} /> Back to the learning app
        </Link>
      </section>
      <section className="admin-access-form">
        <span className="admin-access-icon">
          <ShieldCheck size={25} />
        </span>
        <h2>Administrator sign in</h2>
        <p>Use your administrator account to open the publishing studio.</p>
        {user && user.role !== "ADMIN" && (
          <p className="notice">
            Your current account has learner access. Sign in with an
            administrator account to continue.
          </p>
        )}
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            setError("");
            setBusy(true);
            try {
              const account = await api<User>("/auth/login", "POST", {
                email,
                password,
                adminOnly: true,
              });
              if (account.role !== "ADMIN")
                throw new Error("An administrator account is required.");
              client.setQueryData(["me"], account);
              await client.invalidateQueries();
              navigate("/admin", { replace: true });
            } catch (failure) {
              setError(
                failure instanceof Error
                  ? failure.message
                  : "Sign in could not complete.",
              );
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field label="Administrator email">
            <input
              required
              type="email"
              maxLength={254}
              autoComplete="username"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              disabled={busy}
            />
          </Field>
          <Field label="Administrator password">
            <input
              required
              type="password"
              maxLength={72}
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              disabled={busy}
            />
          </Field>
          <FormError message={error} />
          <button className="primary" disabled={busy}>
            {busy ? "Signing in…" : "Open publishing studio"}
            <ArrowRight size={17} />
          </button>
        </form>
        <Link to="/forgot-password">Forgot password?</Link>
      </section>
    </main>
  );
}
