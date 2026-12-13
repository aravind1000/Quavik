import { lazy, Suspense } from "react";
import { useSearchParams } from "react-router-dom";
import { Loading } from "./ui";
import { RetiredFeature } from "./retired-feature";

const SpokenInterviewStudio = lazy(() => import("./interview-studio"));

export function InterviewStudio() {
  const [params] = useSearchParams();
  if (params.get("legacy") === "1")
    return <RetiredFeature title="The earlier interview workspace" />;
  return (
    <Suspense fallback={<Loading />}>
      <SpokenInterviewStudio />
    </Suspense>
  );
}
