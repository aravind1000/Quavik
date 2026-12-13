export interface User {
  id: string;
  email: string;
  displayName: string;
  timezone: string;
  role: string;
  emailVerified?: boolean;
}
export interface Config {
  name: string;
  tagline: string;
  executionAvailable: boolean;
  paymentAvailable: boolean;
  paymentProvider?: "RAZORPAY";
  paymentMode?: "TEST" | "LIVE";
  paymentUnavailableReason?: string;
  development: boolean;
  price: number;
  currency: string;
}
export interface Example {
  input: string;
  output: string;
  explanation?: string;
}
export interface Content {
  id: string;
  kind: string;
  title: string;
  topic: string;
  difficulty: string;
  minutes: number;
  access: string;
  version: number;
  summary: string;
  body?: string;
  resources?: { title: string; url: string }[];
  ticket?: string;
  overview?: string;
  symptom?: string;
  baselineFailure?: string;
  referenceGuarantee?: string;
  prerequisites?: string[];
  hints?: string[];
  hintCount?: number;
  constraints?: unknown;
  seedRows?: unknown;
  ordering?: unknown;
  duplicateSemantics?: unknown;
  schemaDescription?: unknown;
  starterCode?: string;
  examples?: Example[];
  checks?: { question: string; options: string[] }[];
  questions?: string[];
  schema?: unknown;
  rubric?: unknown;
  followUp?: unknown;
  evidence?: unknown;
  allowedFiles?: unknown;
  steps?: unknown;
  solution?: string;
  status?: string;
}
export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  size: number;
}
export type Row = Record<string, any>;
export function rows(value: unknown): Row[] {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object") {
    const v = value as Row;
    return (
      v.items ??
      v.tasks ??
      v.notes ??
      v.attempts ??
      v.shares ??
      v.messages ??
      []
    );
  }
  return [];
}
export function readable(value: unknown): string {
  return typeof value === "string"
    ? value
    : (JSON.stringify(value, null, 2) ?? "");
}
