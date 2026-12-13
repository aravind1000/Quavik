import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CalendarDays,
  Check,
  Code2,
  Database,
  FlaskConical,
  Layers3,
  LockKeyhole,
  Sparkles,
  Terminal,
} from "lucide-react";
import { api } from "./api";
import type { Content, Page } from "./types";
import { ContentCard, ErrorState, useSession } from "./ui";
import { SpatialPreview } from "./motion";
import { PlatformOverview, PublicFaq } from "./home-features";
import { CampaignCards, SiteLink, useSiteContent } from "./site-content";

const subjects = [
  {
    title: "DSA",
    detail: "Patterns, not memorisation",
    path: "/dsa",
    kind: "DSA",
    Icon: Code2,
    tone: "violet",
  },
  {
    title: "SQL",
    detail: "Make every query count",
    path: "/sql",
    kind: "SQL",
    Icon: Database,
    tone: "blue",
  },
  {
    title: "System thinking",
    detail: "Design around real constraints",
    path: "/design",
    kind: "DESIGN",
    Icon: Layers3,
    tone: "amber",
  },
];

export function Landing() {
  const site = useSiteContent();
  const { config, user } = useSession();
  const catalogue = useQuery({
    queryKey: ["catalogue", "landing", "overview"],
    queryFn: () => api<Page<Content>>("/catalogue?size=100"),
  });
  const incidents =
    catalogue.data?.items.filter((item) => item.kind === "INCIDENT") ?? [];
  return (
    <div className="landing-page qv-landing">
      <section className="rally-hero" aria-labelledby="landing-headline">
        <div className="rally-hero-copy">
          <div className="hero-kicker">
            <Sparkles size={14} />
            <span>
              {site.data?.heroEyebrow ||
                "YOUR SPACE TO BUILD ENGINEERING INSTINCT."}
            </span>
            <span className="kicker-line" />
          </div>
          {site.data?.heroHeadline ? (
            <h1 id="landing-headline" style={{ whiteSpace: "pre-line" }}>
              {site.data.heroHeadline}
            </h1>
          ) : (
            <h1 id="landing-headline">
              Build intuition.
              <br />
              <span>Write with confidence.</span>
            </h1>
          )}
          <p>
            {site.data?.heroDescription || (
              <>
                {config?.tagline ??
                  "A thoughtful path from practice to understanding."}{" "}
                Connect DSA, SQL and design through original exercises,
                thoughtful roadmaps and practical Java incident investigations.
              </>
            )}
          </p>
          <div className="hero-actions">
            {site.data?.heroCtaLabel && site.data.heroCtaUrl ? (
              <SiteLink
                className="button primary hero-primary"
                url={site.data.heroCtaUrl}
              >
                {site.data.heroCtaLabel}
                <ArrowUpRight size={18} />
              </SiteLink>
            ) : (
              <Link
                className="button primary hero-primary"
                to={user ? "/dashboard" : "/prep"}
              >
                Find your starting point <ArrowUpRight size={18} />
              </Link>
            )}
            {site.data?.secondaryCtaLabel && site.data.secondaryCtaUrl ? (
              <SiteLink
                className="button hero-secondary"
                url={site.data.secondaryCtaUrl}
              >
                {site.data.secondaryCtaLabel}
                <ArrowUpRight size={17} />
              </SiteLink>
            ) : (
              <Link className="button hero-secondary" to="/labs/the-last-seat">
                <FlaskConical size={17} /> Try a free incident
              </Link>
            )}
          </div>
          <div className="hero-reassurance">
            <span>
              <Check size={14} /> Original learning content
            </span>
            <span>
              <Check size={14} /> Private notes and drafts
            </span>
          </div>
          <a className="hero-discover" href="#choose-your-path">
            <span>
              <ArrowDown size={14} />
            </span>{" "}
            Explore the practice pathways
          </a>
        </div>
        <div className="qv-hero-workbench">
          <div className="qv-scene-heading">
            <span>
              <span /> SCENARIO PREVIEW
            </span>
            <span>JAVA INCIDENT</span>
          </div>
          <SpatialPreview />
          <div className="qv-scene-footer">
            <span>Authored scenario. No live telemetry.</span>
            <Link to="/labs/the-last-seat">
              Open The Last Seat <ArrowUpRight size={13} />
            </Link>
          </div>
        </div>
      </section>

      <CampaignCards placement="HOME" />

      <section
        className="qv-practice-cycle"
        aria-label="A connected way to practise"
      >
        <Link to="/prep">
          <span className="qv-cycle-number">01</span>
          <div>
            <strong>Find your route.</strong>
            <span>A roadmap with room to choose.</span>
          </div>
          <ArrowUpRight size={15} />
        </Link>
        <Link to="/dsa">
          <span className="qv-cycle-number">02</span>
          <div>
            <strong>Work the problem.</strong>
            <span>Make the reasoning your own.</span>
          </div>
          <ArrowUpRight size={15} />
        </Link>
        <Link to="/labs">
          <span className="qv-cycle-number">03</span>
          <div>
            <strong>Follow the evidence.</strong>
            <span>Put your understanding to work.</span>
          </div>
          <ArrowUpRight size={15} />
        </Link>
      </section>

      <section
        className="subject-ribbon"
        aria-label="Explore learning subjects"
      >
        <div className="ribbon-intro">
          <span className="eyebrow">THE BUILDING BLOCKS</span>
          <strong>
            One connected
            <br />
            learning workspace.
          </strong>
        </div>
        {subjects.map(({ title, detail, path, kind, Icon, tone }) => (
          <Link to={path} className={`ribbon-subject tone-${tone}`} key={kind}>
            <span className="subject-icon">
              <Icon size={23} />
            </span>
            <div>
              <strong>{title}</strong>
              <span>{detail}</span>
              {catalogue.data && (
                <small>
                  {
                    catalogue.data.items.filter((item) => item.kind === kind)
                      .length
                  }{" "}
                  original {kind === "LESSON" ? "lessons" : "exercises"}
                </small>
              )}
            </div>
            <ArrowUpRight size={15} />
          </Link>
        ))}
      </section>

      <section className="rally-section" id="choose-your-path">
        <div className="rally-section-heading">
          <div>
            <div className="eyebrow">
              TWO EXPERIENCES. ONE STRONGER ENGINEER.
            </div>
            <h2>
              Prepare for the interview.
              <br />
              <span>Practise for everything after.</span>
            </h2>
          </div>
          <p>
            Build the foundations, then explore the messy parts. Your learning
            connects across both.
          </p>
        </div>
        <div className="path-grid">
          <Link className="path-card prep-path" to="/prep">
            <div className="path-card-top">
              <span className="path-number">
                01 / {config?.name ?? "Quavik"} PREP
              </span>
              <span className="path-arrow">
                <ArrowUpRight size={22} />
              </span>
            </div>
            <div
              className="path-illustration prep-illustration"
              aria-hidden="true"
            >
              <div className="mini-code-card">
                <Code2 size={20} />
                <span>Find the pattern.</span>
                <i />
                <i />
                <i />
              </div>
              <span className="pattern-bracket">{"{ }"}</span>
              <span className="pattern-dot" />
            </div>
            <h3>
              Make the fundamentals
              <br />
              second nature.
            </h3>
            <p>
              Original DSA and SQL exercises, plus design prompts. A clear
              roadmap with room to learn your own way.
            </p>
            <div className="path-tags">
              <span>DSA</span>
              <span>SQL</span>
              <span>Roadmaps</span>
              <span>Design</span>
            </div>
            <span className="path-link">
              Explore Interview Prep <ArrowRight size={16} />
            </span>
          </Link>
          <Link className="path-card labs-path" to="/labs">
            <div className="path-card-top">
              <span className="path-number">
                02 / {config?.name ?? "Quavik"} LABS
              </span>
              <span className="path-arrow">
                <ArrowUpRight size={22} />
              </span>
            </div>
            <div
              className="path-illustration labs-illustration"
              aria-hidden="true"
            >
              <div className="mini-incident-card">
                <FlaskConical size={23} />
                <div>
                  <small>SCENARIO EVIDENCE</small>
                  <strong>Something doesn’t add up.</strong>
                </div>
              </div>
              <span className="evidence-thread" />
              <span className="evidence-node">?</span>
            </div>
            <h3>
              The bug is only
              <br />
              the beginning.
            </h3>
            <p>
              Investigate fictional incidents in Java applications. Read the
              evidence, test a hypothesis and defend your fix.
            </p>
            <div className="path-tags">
              <span>Concurrency</span>
              <span>Transactions</span>
              <span>Retries</span>
            </div>
            <span className="path-link">
              Step into Incident Labs <ArrowRight size={16} />
            </span>
          </Link>
        </div>
      </section>

      <PlatformOverview items={catalogue.data?.items ?? []} />

      <section className="rally-section rhythm-section">
        <div className="rhythm-copy">
          <div className="eyebrow">BIG AMBITIONS. REAL LIFE.</div>
          <h2>
            A rhythm that fits
            <br />
            <span>around your day.</span>
          </h2>
          <p>
            Choose your goals and available time. See what fits, know what comes
            next, and keep the notes that make it stick.
          </p>
          <Link to="/planner" className="button">
            Find your learning rhythm <ArrowRight size={17} />
          </Link>
          <div className="rhythm-note">
            <LockKeyhole size={14} /> Your notes and learning profile are
            private by default.
          </div>
        </div>
        <div className="rhythm-grid">
          <Link to="/planner" className="rhythm-card">
            <span className="subject-icon tone-violet">
              <CalendarDays size={22} />
            </span>
            <h3>A plan with breathing room.</h3>
            <p>
              Honest time estimates, clear capacity and flexible rescheduling.
            </p>
            <ArrowUpRight size={18} />
          </Link>
          <Link to="/notes" className="rhythm-card">
            <span className="subject-icon tone-coral">
              <BookOpen size={22} />
            </span>
            <h3>Make understanding last.</h3>
            <p>Keep private fieldnotes beside the ideas you want to revisit.</p>
            <ArrowUpRight size={18} />
          </Link>
          <Link to="/interview" className="rhythm-card rhythm-wide">
            <span className="subject-icon tone-blue">
              <Terminal size={22} />
            </span>
            <div>
              <h3>A story behind every solution.</h3>
              <p>
                Practise explaining your investigation in Interview Studio, then
                review the evidence from your session.
              </p>
            </div>
            <ArrowUpRight size={18} />
          </Link>
        </div>
      </section>

      <section className="rally-section incident-showcase">
        <div className="rally-section-heading">
          <div>
            <div className="eyebrow">THE HAPPY PATH IS HALF THE STORY</div>
            <h2>
              Small incidents.
              <br />
              <span>Deep engineering lessons.</span>
            </h2>
          </div>
          <Link to="/labs" className="button">
            View all incidents <ArrowUpRight size={16} />
          </Link>
        </div>
        {catalogue.isError ? (
          <ErrorState
            error={catalogue.error}
            retry={() => void catalogue.refetch()}
          />
        ) : (
          <div className="card-grid">
            {incidents.slice(0, 3).map((item, index) => (
              <ContentCard item={item} index={index} key={item.id} />
            ))}
            {catalogue.isPending && (
              <p className="muted" role="status">
                Loading the original incident catalogue…
              </p>
            )}
          </div>
        )}
        <p className="scenario-caption">
          Authored, fictional evidence. Local practice projects. Hosted
          verification is currently unavailable.
        </p>
      </section>

      <section className="rally-cta">
        <div className="cta-orbit" aria-hidden="true">
          <span />
          <span />
          <Code2 size={42} />
        </div>
        <div>
          <div className="eyebrow">START SMALL. GO DEEP.</div>
          <h2>
            Your next chapter
            <br />
            starts with one good question.
          </h2>
          <p>
            Free exercises. A real incident to explore. A workspace to make your
            own.
          </p>
        </div>
        <Link to={user ? "/dashboard" : "/register"} className="button primary">
          {user ? "Back to your workspace" : "Create your free workspace"}{" "}
          <ArrowUpRight size={18} />
        </Link>
      </section>
      {site.data?.faqs?.length ? (
        <section className="site-faq" aria-label="Frequently asked questions">
          <h2>Frequently asked questions</h2>
          {site.data.faqs.map((faq, index) => (
            <details key={index}>
              <summary>{faq.question}</summary>
              <p>{faq.answer}</p>
            </details>
          ))}
        </section>
      ) : (
        <PublicFaq />
      )}
      <footer className="rally-footer">
        <div>
          <strong>{config?.name ?? "Quavik"}</strong>
          <span>{config?.tagline}</span>
        </div>
        {site.data?.footerLinks?.length ? (
          <div>
            {site.data.footerLinks.map((link, index) => (
              <SiteLink key={index} url={link.url}>
                {link.label}
              </SiteLink>
            ))}
          </div>
        ) : (
          <div>
            <Link to="/prep">Explore Prep</Link>
            <Link to="/labs">Incident Labs</Link>
            <Link to="/pricing">Access & pricing</Link>
            <Link to="/resources">Resources</Link>
            <Link to="/community">Community</Link>
            <Link to="/support">Help & support</Link>
            <Link to="/events">Events</Link>
            <Link to="/daily-challenge">Daily challenge</Link>
          </div>
        )}
        {(site.data?.contactUrl || site.data?.contactEmail) && (
          <div className="site-footer-extra">
            {site.data.contactUrl && (
              <SiteLink url={site.data.contactUrl}>Contact us</SiteLink>
            )}
            {site.data.contactEmail && (
              <a href={`mailto:${site.data.contactEmail}`}>
                {site.data.contactEmail}
              </a>
            )}
          </div>
        )}
        <p>
          {site.data?.footerText ||
            "Original content. Fictional incidents. Independent learning, without hiring guarantees."}
        </p>
        <Link to="/admin/login">Administrator sign in</Link>
      </footer>
    </div>
  );
}
