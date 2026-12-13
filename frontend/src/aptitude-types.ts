export type AptitudeSection = "QUANTITATIVE" | "LOGICAL" | "VERBAL";
export type AptitudeMode = "PRACTICE" | "MOCK";
export type AptitudeViewMode = "resources" | "practice" | "mocks";
export const aptitudeSections = [
  {
    id: "QUANTITATIVE",
    label: "Quantitative",
    description:
      "Build confidence with numbers, rates, proportions and probability.",
  },
  {
    id: "LOGICAL",
    label: "Logical reasoning",
    description:
      "Work through patterns, dependencies and carefully stated conclusions.",
  },
  {
    id: "VERBAL",
    label: "Verbal ability",
    description: "Read precisely, revise sentences and communicate clearly.",
  },
] as const;
export interface AptitudeProgress {
  completedAttempts: number;
  bestCorrect: number | null;
  latestSessionId: string | null;
  activeSessionId: string | null;
}
export interface AptitudeSet {
  id: string;
  version: number;
  title: string;
  description: string;
  section: AptitudeSection;
  topicId: string;
  topicTitle: string;
  mode: AptitudeMode;
  questionCount: number;
  questionIds: string[];
  durationSeconds: number;
  reusesQuestionPool: boolean;
  progress: AptitudeProgress | null;
}
export interface AptitudeQuestion {
  id: string;
  version: number;
  title: string;
  section: AptitudeSection;
  topic: string;
  difficulty: string;
  minutes: number;
  prompt: string;
  options: string[];
}
export interface AptitudeTopic {
  id: string;
  title: string;
  description: string;
  resourceMarkdown: string;
  questionCount: number;
  completedCount: number | null;
  sets: AptitudeSet[];
}
export interface AptitudeTrack {
  id: string;
  title: string;
  section: AptitudeSection;
  description: string;
  questionCount: number;
  completedCount: number | null;
  topics: AptitudeTopic[];
}
export interface AptitudeCatalogue {
  tracks: AptitudeTrack[];
  provenance: "SERVER_KNOWLEDGE_CHECK";
}
export interface AptitudeSetDetail extends AptitudeSet {
  questions: AptitudeQuestion[];
}
export interface AptitudeFeedback {
  correct: boolean;
  answer: number;
  explanation: string;
}
export interface AptitudeSessionQuestion extends AptitudeQuestion {
  selected: number | null;
  checked: boolean;
  feedback?: AptitudeFeedback;
}
export interface AptitudeSession {
  id: string;
  setId: string;
  setVersion: number;
  title: string;
  section: AptitudeSection;
  topicId: string;
  mode: AptitudeMode;
  status: "ACTIVE" | "PAUSED" | "COMPLETED";
  elapsedSeconds: number;
  remainingSeconds: number;
  durationSeconds: number;
  timedOut: boolean;
  createdAt: string;
  completedAt: string | null;
  questions: AptitudeSessionQuestion[];
  answeredCount: number;
  checkedCount: number;
  result: {
    correct: number;
    total: number;
    unanswered: number;
    provenance: string;
    verifiedCoding: false;
  } | null;
  provenance: "SERVER_KNOWLEDGE_CHECK";
  verifiedCoding: false;
}
export interface AptitudeDailyTask {
  id: string;
  title: string;
  completed: boolean;
  href: string;
}
export interface AptitudeCatalogueViewProps {
  track: AptitudeTrack;
  mode: AptitudeViewMode;
  query: string;
  authenticated: boolean;
  dailyTasks: AptitudeDailyTask[];
  plannerState?: "loading" | "ready" | "unavailable";
  onMode: (mode: AptitudeViewMode) => void;
  onSearch: (query: string) => void;
  onOpenSet: (set: AptitudeSet) => void;
  onOpenResource: (topic: AptitudeTopic) => void;
}
export interface AptitudeContextNavigationProps {
  section: AptitudeSection;
  topic?: AptitudeTopic;
  sets: AptitudeSet[];
  currentSetId?: string;
  onBack: () => void;
  onOpenSet: (set: AptitudeSet) => void;
  onOpenResource: () => void;
}
export interface AptitudeSetOverviewViewProps {
  set: AptitudeSetDetail;
  authenticated: boolean;
  busy: boolean;
  error?: string;
  onStart: () => void;
  onResume?: () => void;
}
export interface AptitudeWorkspaceViewProps {
  session: AptitudeSession;
  currentIndex: number;
  elapsedSeconds: number;
  busy: boolean;
  error?: string;
  onSelect: (selected: number) => void;
  onCheck: () => void;
  onNavigate: (index: number) => void;
  onPause: () => void;
  onResume: () => void;
  onRetake: () => void;
  onSubmit: () => void;
}
