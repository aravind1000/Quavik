export type RankingPeriod = "MONTH" | "ALL_TIME";
export type RankingScope = "GLOBAL" | "FRIENDS";
export interface GamificationMe {
  preferences: {
    version: number;
    alias: string;
    optedIn: boolean;
    equippedTitle: string | null;
  };
  totalCoins: number;
  availableCoins: number;
  monthlyCoins: number;
  studyDays: number;
  monthlyStudyDays: number;
  globalRank: number | null;
  friendsRank: number | null;
  rankPeriod: "MONTH";
  title: string | null;
  trophies: {
    id: string;
    label: string;
    requiredDays: number;
    currentDays: number;
    earned: boolean;
  }[];
  titles: {
    id: string;
    label: string;
    requiredDays: number;
    earned: boolean;
    equipped: boolean;
  }[];
  friendCount: number;
  pendingChallenges: number;
  rules: string[];
}
export interface RankingEntry {
  publicId: string;
  alias: string;
  rank: number;
  score: number;
  studyDays: number;
  title: string | null;
  isMe: boolean;
}
export interface Leaderboard {
  period: RankingPeriod;
  scope: RankingScope;
  periodStart: string | null;
  periodEnd: string;
  today: string;
  entries: RankingEntry[];
  top: RankingEntry[];
  own: RankingEntry | null;
  total: number;
  page: number;
  size: number;
  hasNext: boolean;
  rules: string[];
}
export interface GamePage<T> {
  items: T[];
  total: number;
  page: number;
  size: number;
  hasNext: boolean;
}
export interface FriendIdentity {
  publicId: string;
  alias: string;
  title: string | null;
}
export interface FriendRecord {
  id: string;
  friend: FriendIdentity;
  createdAt: string;
}
export interface InviteMetadata {
  id: string;
  status: "PENDING" | "ACCEPTED" | "REVOKED" | "EXPIRED";
  createdAt: string;
  expiresAt: string;
  acceptedAt: string | null;
}
export interface CreatedInvite {
  invite: InviteMetadata;
  token: string;
  href: string;
}
export interface InvitePreview {
  inviter: FriendIdentity;
  expiresAt: string;
  isOwn: boolean;
  alreadyFriends: boolean;
  canAccept: boolean;
  reason?:
    | "OWN_INVITATION"
    | "ALREADY_FRIENDS"
    | "ALIAS_REQUIRED"
    | "FRIEND_LIMIT"
    | null;
}
export interface Challenge {
  id: string;
  title: string;
  mode: "DUEL" | "COOPERATIVE";
  status:
    | "PENDING"
    | "ACTIVE"
    | "DECLINED"
    | "CANCELLED"
    | "COMPLETED"
    | "DRAW"
    | "EXPIRED";
  durationDays: number;
  goalDays: number;
  createdAt: string;
  invitationExpiresAt: string;
  startedAt: string | null;
  deadlineAt: string | null;
  completedAt: string | null;
  progressUpdatedAt: string | null;
  settled: boolean;
  winnerPublicId: string | null;
  reason: string | null;
  participants: (FriendIdentity & {
    role: "CHALLENGER" | "FRIEND";
    isMe: boolean;
    studyDays: number;
    goalReached: boolean;
  })[];
  canAccept: boolean;
  canDecline: boolean;
  canCancel: boolean;
  canRefresh: boolean;
  rules: { id: string; dateBasis: "UTC"; description: string; notes: string[] };
}
