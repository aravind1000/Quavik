import {
  getEditorLanguage,
  type EditorLanguageId,
  type StoredLanguageId,
} from "./editor-languages";
import { getLanguageStarter } from "./language-templates";

export const newJavaProgram = getLanguageStarter("java");

export interface SnippetBody {
  id?: string;
  title: string;
  description: string;
  language: StoredLanguageId;
  code: string;
  contentId?: string | null;
  tags?: string[];
}
interface LanguageBuffer {
  body: SnippetBody;
  baseline: string;
}
export interface SnippetEditor extends SnippetBody {
  baseline: string;
  buffers?: Partial<Record<StoredLanguageId, LanguageBuffer>>;
  draftVersion?: 2;
}
function bodyOf(editor: SnippetBody): SnippetBody {
  return {
    id: editor.id,
    title: editor.title,
    description: editor.description,
    language: editor.language,
    code: editor.code,
    contentId: editor.contentId,
    tags: editor.tags,
  };
}
function signature(body: SnippetBody): string {
  return JSON.stringify([
    body.id ?? null,
    body.title,
    body.description,
    body.language,
    body.code,
    body.contentId ?? null,
    body.tags ?? [],
  ]);
}
export function createSnippetEditor(body: SnippetBody): SnippetEditor {
  return {
    ...bodyOf(body),
    baseline: signature(body),
    buffers: {},
    draftVersion: 2,
  };
}
export function normalizeSnippetEditor(editor: SnippetEditor): SnippetEditor {
  if (editor.draftVersion === 2) return editor;
  let baseline = bodyOf(editor);
  try {
    baseline = { ...baseline, ...(JSON.parse(editor.baseline) as SnippetBody) };
  } catch {
    /* Preserve an older browser draft even when its baseline is unavailable. */
  }
  return {
    ...editor,
    baseline: signature(baseline),
    buffers: {},
    draftVersion: 2,
  };
}
export function switchSnippetLanguage(
  raw: SnippetEditor,
  language: EditorLanguageId,
): SnippetEditor {
  const editor = normalizeSnippetEditor(raw);
  const next = getEditorLanguage(language)!.storageId;
  if (next === editor.language) return editor;
  const buffers = {
    ...editor.buffers,
    [editor.language]: { body: bodyOf(editor), baseline: editor.baseline },
  };
  const stored = buffers[next];
  const body: SnippetBody = stored?.body ?? {
    title: editor.title,
    description: editor.description,
    language: next,
    code: getLanguageStarter(next),
    contentId: editor.contentId,
    tags: [...(editor.tags ?? [])],
  };
  return {
    ...body,
    baseline: stored?.baseline ?? signature(body),
    buffers,
    draftVersion: 2,
  };
}
export function otherUnsavedSnippetLanguages(
  raw: SnippetEditor,
): StoredLanguageId[] {
  const editor = normalizeSnippetEditor(raw);
  return (
    Object.entries(editor.buffers ?? {}) as [StoredLanguageId, LanguageBuffer][]
  )
    .filter(
      ([language, buffer]) =>
        language !== editor.language &&
        signature(buffer.body) !== buffer.baseline,
    )
    .map(([language]) => language);
}
export function snippetHasChanges(raw: SnippetEditor | null): boolean {
  if (!raw) return false;
  const editor = normalizeSnippetEditor(raw);
  return (
    signature(editor) !== editor.baseline ||
    otherUnsavedSnippetLanguages(editor).length > 0
  );
}
export function snippetPayload(editor: SnippetEditor) {
  const { id: discarded, ...body } = bodyOf(editor);
  void discarded;
  return body;
}
export function recordSavedSnippet(
  raw: SnippetEditor,
  saved: SnippetBody,
): SnippetEditor {
  const editor = normalizeSnippetEditor(raw);
  const body = bodyOf(saved);
  const baseline = signature(body);
  return {
    ...body,
    baseline,
    buffers: { ...editor.buffers, [body.language]: { body, baseline } },
    draftVersion: 2,
  };
}
