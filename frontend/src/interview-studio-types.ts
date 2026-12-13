import type { WhiteboardValue } from "./interview-whiteboard-model";
export type StudioLanguage =
  "java" | "python" | "javascript" | "typescript" | "sql";
export interface StudioCriterion {
  id: string;
  title: string;
  description: string;
  weight: number;
  required: boolean;
  evidenceTypes: string[];
}
export interface StudioBlueprintRound {
  position: number;
  title: string;
  taskKind: "CODE" | "WHITEBOARD" | "TEXT";
  minutes: number;
  threshold: number;
  criteria: StudioCriterion[];
}
export interface StudioBlueprint {
  id: string;
  version: number;
  title: string;
  category: "TECH" | "MANAGEMENT" | "GENERAL";
  level: "BEGINNER" | "INTERMEDIATE" | "ADVANCED";
  summary: string;
  generic: boolean;
  sourceLabel: string;
  sourceUrl: string | null;
  sourceCheckedAt: string | null;
  rounds: StudioBlueprintRound[];
  publication?: string;
  liveVersion?: number | null;
}
export interface StudioCatalogue {
  blueprints: StudioBlueprint[];
  categories?: (string | { id: string; label: string })[];
  companies?: (string | { id?: string; name?: string; label?: string })[];
  roles?:
    | (string | { id?: string; name?: string; label?: string })[]
    | Partial<
        Record<
          StudioBlueprint["category"],
          (string | { id?: string; name?: string; label?: string })[]
        >
      >;
  capabilities: {
    liveConfigured: boolean;
    reason: string;
    provider: string;
    liveModel: string;
    textModel: string;
    language: string[];
    audioInputRate: number;
    audioOutputRate: number;
    maxAudioBytes: number;
    runner: { configured: boolean; languages: string[]; reason: string };
  };
  resume?: {
    extensions: string[];
    maxBytes: number;
    maxPdfPages: number;
    approvalRequired: boolean;
  };
}
export interface StudioSetup {
  category: StudioBlueprint["category"];
  company: string;
  role: string;
  blueprintId: string;
  blueprintVersion?: number;
  experience: string;
  difficulty: StudioBlueprint["level"];
  targetSkills: string[];
  codingLanguage: StudioLanguage;
  durationMinutes: number;
  journeyMode: "FULL" | "ROUND";
  selectedRound: number;
  language: "en";
  mode: "SIMULATION" | "COACHING";
  profileId: string | null;
  jobDescription: string;
  typingAccommodation?: boolean;
}
export interface StudioTask {
  id?: string;
  kind?: string;
  title?: string;
  prompt?: string;
  statement?: string;
  description?: string;
  starterCode?: string;
  language?: StudioLanguage;
  schema?: string;
  examples?: { input: string; output: string; explanation?: string }[];
  constraints?: string[];
}
export interface LiveRound {
  id: string;
  position: number;
  title: string;
  status: string;
  activeSeconds: number;
  maxSeconds: number;
  taskKind:
    "INTRO" | "VOICE_QUESTION" | "CODING" | "CODE" | "WHITEBOARD" | "TEXT";
  currentQuestion:
    string | { id?: string; prompt?: string; text?: string } | null;
  task: StudioTask | null;
  rubric: StudioCriterion[];
  outcome: string | null;
  evaluation: Record<string, unknown> | null;
  practiceOverride: boolean;
}
export interface StudioArtifact {
  id: string;
  roundId: string;
  kind: "CODE" | "WHITEBOARD";
  version: number;
  content: {
    language?: StudioLanguage;
    code?: string;
    board?: WhiteboardValue;
    explanation?: string;
    execution?: unknown;
  };
}
export interface StudioEvent {
  id: string;
  sequence: number;
  kind: string;
  role: string;
  text: string;
  payload: unknown;
  createdAt: string;
}
export interface LiveSession {
  mediaRequirements?: {
    policy: "CAMERA_MIC_REQUIRED" | "LEGACY_OPTIONAL";
    required: boolean;
    cameraRequired: boolean;
    microphoneRequired: boolean;
    lastConfirmedAt: string | null;
    notice: string;
  };
  id: string;
  title: string;
  status: string;
  version: number;
  setup: StudioSetup;
  blueprint: StudioBlueprint;
  currentRoundIndex: number;
  rounds: LiveRound[];
  currentRound: LiveRound | null;
  artifacts: StudioArtifact[];
  events: StudioEvent[];
  provider: { configured: boolean; reason: string };
  creditQuote?: CreditQuote;
  createdAt: string;
  updatedAt: string;
}
export interface LiveTicket {
  ticket: string;
  expiresAt: string;
  url: string;
  inputSampleRate: number;
  outputSampleRate: number;
}
export interface StudioProfile {
  id: string;
  version: number;
  approved: boolean;
  sourceResumeId: string | null;
  summary: string;
  targetRole: string;
  yearsExperience: number | null;
  skills: string[];
  experience: { role: string; organization: string; description: string }[];
  projects: { name: string; description: string; technologies: string[] }[];
  education: { qualification: string; institution: string }[];
  createdAt: string;
  updatedAt: string;
}
export interface StudioResume {
  id: string;
  status: "QUEUED" | "PARSING" | "REVIEW_REQUIRED" | "FAILED";
  progress: number;
  fileName: string;
  bytes: number;
  profileId: string | null;
  errorCode: string | null;
  extractedText: string | null;
  createdAt: string;
}
export interface CreditQuote {
  canJoin?: boolean;
  heldForRoundSeconds?: number;
  requiredSeconds: number;
  availableSeconds: number;
  shortfallSeconds: number;
  canReserve: boolean;
  secondsPerCredit: number;
}
export interface StudioCreditWallet {
  availableSeconds: number;
  heldSeconds: number;
  availableCredits: number;
  heldCredits: number;
  totalGrantedSeconds: number;
  totalSpentSeconds: number;
  secondsPerCredit: number;
  emailVerified: boolean;
  canClaimWelcome: boolean;
  canClaimReward: boolean;
  policy: {
    welcomeCredits: number;
    welcomeExpiryDays: number;
    monthlyPlanCredits: number;
    rewardCredits: number;
    rewardMinActiveSeconds: number;
    rewardExpiryDays: number;
    version: number;
  };
  lots: {
    id: string;
    source: string;
    grantedSeconds: number;
    balanceSeconds: number;
    heldSeconds: number;
    expiresAt: string | null;
    mode: string;
    revokedAt: string | null;
  }[];
  notice: string;
}
export interface StudioCreditPack {
  id: string;
  title: string;
  description: string;
  credits: number;
  creditSeconds: number;
  priceMinor: number;
  currency: string;
  mode: "TEST" | "LIVE";
  enabled: boolean;
  paymentAvailable: boolean;
  editVersion: number;
}
export interface StudioReport {
  reportId: string;
  sessionId: string;
  createdAt: string;
  provenance: "GEMINI_ADVISORY" | "DETERMINISTIC_EVIDENCE";
  overallScore: number | null;
  outcome: string;
  summary: string;
  rounds: {
    roundId: string;
    position: number;
    title: string;
    score: number | null;
    outcome: string;
    evidenceStatus: string;
    criteria: {
      id: string;
      title: string;
      score: number | null;
      evidenceStatus: string;
      evidenceIds: string[];
      notes: string;
    }[];
  }[];
  priorities: { title: string; contentId: string; href: string }[];
  limitations: string[];
}
export interface StudioReportJob {
  id: string | null;
  status: string;
  progress: number;
  snapshotHash: string;
  reportId: string | null;
  errorCode: string | null;
  result?: StudioReport;
  report?: StudioReport;
}
export function studioRows<T>(value: T[] | { items: T[] }): T[] {
  if (Array.isArray(value)) return value;
  if (value && Array.isArray(value.items)) return value.items;
  throw new Error(
    "The server returned an unsupported list response. Please refresh.",
  );
}
export function studioClock(seconds: number) {
  const bounded = Math.max(0, Math.floor(seconds));
  return `${Math.floor(bounded / 60)
    .toString()
    .padStart(2, "0")}:${(bounded % 60).toString().padStart(2, "0")}`;
}
