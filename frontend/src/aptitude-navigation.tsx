import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { api } from "./api";
import { useSession } from "./ui";
import { AptitudeContextNavigation } from "./aptitude-views";
import {
  aptitudeBase,
  aptitudeSection,
  aptitudeSetPath,
} from "./aptitude-model";
import type { AptitudeCatalogue } from "./aptitude-types";

export function isAptitudeSetRoute(pathname: string) {
  return /^\/aptitude\/(quantitative|logical|verbal)\/sets\/[^/]+$/.test(
    pathname,
  );
}
export function AptitudeNavigation({ onNavigate }: { onNavigate: () => void }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { user } = useSession();
  const parts = pathname.split("/");
  const section = aptitudeSection(parts[2])!;
  const catalogue = useQuery({
    queryKey: ["aptitude-catalogue", user?.id, section],
    queryFn: () =>
      api<AptitudeCatalogue>("/aptitude/catalogue?section=" + section),
  });
  const destination = (path: string) => {
    navigate(path);
    onNavigate();
  };
  let setId = "";
  try {
    setId = decodeURIComponent(parts[4]);
  } catch {
    /* The page displays the invalid route. */
  }
  const topic = catalogue.data?.tracks
    .flatMap((track) => track.topics)
    .find((item) => item.sets.some((set) => set.id === setId));
  return catalogue.isError ? (
    <nav
      className="aptitude-context-navigation"
      aria-label="Aptitude workspace"
    >
      <Link to={aptitudeBase(section)} onClick={onNavigate}>
        Back to topics
      </Link>
      <p role="alert">Set navigation could not load.</p>
      <button type="button" onClick={() => void catalogue.refetch()}>
        Retry navigation
      </button>
    </nav>
  ) : (
    <AptitudeContextNavigation
      section={section}
      topic={topic}
      sets={topic?.sets ?? []}
      currentSetId={setId}
      onBack={() => destination(aptitudeBase(section))}
      onOpenSet={(set) => destination(aptitudeSetPath(set))}
      onOpenResource={() =>
        destination(
          aptitudeBase(section) +
            (topic ? "?resource=" + encodeURIComponent(topic.id) : ""),
        )
      }
    />
  );
}
