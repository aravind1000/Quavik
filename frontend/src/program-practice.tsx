import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Save } from "lucide-react";
import { api } from "./api";
import { CodeWorkbench } from "./code-workbench";
import { getEditorLanguage, type EditorLanguageId } from "./editor-languages";
import { getLanguageStarter } from "./language-templates";
import {
  ErrorState,
  FormError,
  Loading,
  useAction,
  useSession,
  useUnsaved,
} from "./ui";
import type { Content } from "./types";

interface ProgramBuffer {
  code: string;
  savedCode: string;
  id?: string;
  hydrated?: boolean;
  touched?: boolean;
  contentVersion?: number;
}
interface ProgramDraft {
  language: EditorLanguageId;
  buffers: Partial<Record<EditorLanguageId, ProgramBuffer>>;
}
interface ProgramSummary {
  id: string;
  language: string;
  contentId?: string;
  tags?: string[];
}
interface SavedProgram {
  id: string;
  code: string;
  contentVersion?: number;
}
function fresh(language: EditorLanguageId): ProgramBuffer {
  const code = getLanguageStarter(language);
  return { code, savedCode: code };
}
function readProgram(key: string, language: EditorLanguageId): ProgramDraft {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw || raw.length > 4200000) return { language, buffers: {} };
    const value = JSON.parse(raw) as ProgramDraft;
    if (
      !getEditorLanguage(value.language) ||
      !value.buffers ||
      typeof value.buffers !== "object" ||
      Array.isArray(value.buffers) ||
      Object.keys(value.buffers).length > 20
    )
      throw new Error();
    for (const [id, buffer] of Object.entries(value.buffers)) {
      if (
        !getEditorLanguage(id) ||
        !buffer ||
        typeof buffer.code !== "string" ||
        buffer.code.length > 100000 ||
        typeof buffer.savedCode !== "string" ||
        buffer.savedCode.length > 100000 ||
        (buffer.id !== undefined &&
          (typeof buffer.id !== "string" ||
            !/^[a-zA-Z0-9-]{1,100}$/.test(buffer.id)))
      )
        throw new Error();
    }
    return value;
  } catch {
    return { language, buffers: {} };
  }
}

/** Standalone programs are private snippets, separate from versioned exercise answers. */
export function ProgramPractice({ item }: { item: Content }) {
  const { user } = useSession();
  const action = useAction();
  const storageKey = "program-practice:" + (user?.id ?? "anon") + ":" + item.id;
  const [draft, setDraft] = useState(() =>
    readProgram(storageKey, item.kind === "SQL" ? "sql" : "java"),
  );
  const [storageError, setStorageError] = useState("");
  const saving = useRef(false);
  const language = draft.language;
  const buffer = draft.buffers[language] ?? fresh(language);
  const catalogue = useQuery({
    queryKey: ["workspace", "snippets", user?.id],
    queryFn: () => api<ProgramSummary[]>("/workspace/snippets"),
    enabled: !!user,
  });
  const saved = catalogue.data?.find(
    (program) =>
      program.contentId === item.id &&
      program.language === language.toUpperCase() &&
      program.tags?.includes("program-practice"),
  );
  const source = useQuery({
    queryKey: ["program-source", user?.id, saved?.id],
    queryFn: () => api<SavedProgram>("/workspace/snippets/" + saved!.id),
    enabled: !!user && !!saved,
  });
  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(draft));
      setStorageError("");
    } catch {
      setStorageError(
        "Browser program storage is unavailable or full. Your code is still open. Save each language to your account or download it before leaving.",
      );
    }
  }, [storageKey, draft]);
  useEffect(() => {
    if (!source.data) return;
    const value = source.data;
    setDraft((previous) => {
      const current = previous.buffers[language];
      if (current?.touched || current?.hydrated) return previous;
      return {
        ...previous,
        buffers: {
          ...previous.buffers,
          [language]: {
            code: value.code,
            savedCode: value.code,
            id: value.id,
            hydrated: true,
            contentVersion: value.contentVersion,
          },
        },
      };
    });
  }, [source.data, language]);
  useUnsaved(
    Object.values(draft.buffers).some(
      (value) => value && value.code !== value.savedCode,
    ),
  );
  const change = (code: string) =>
    setDraft((previous) => ({
      ...previous,
      buffers: {
        ...previous.buffers,
        [language]: {
          ...(previous.buffers[language] ?? fresh(language)),
          code,
          touched: true,
        },
      },
    }));
  const choose = (next: EditorLanguageId) =>
    setDraft((previous) => ({
      ...previous,
      language: next,
      buffers: {
        ...previous.buffers,
        [language]: previous.buffers[language] ?? fresh(language),
        [next]: previous.buffers[next] ?? fresh(next),
      },
    }));
  const lookupBlocked =
    !!user &&
    (catalogue.isPending ||
      catalogue.isError ||
      (!!saved && (source.isPending || source.isError)));
  const save = async () => {
    if (!user || lookupBlocked || saving.current || buffer.code.length > 100000)
      return;
    saving.current = true;
    const submitted = { ...buffer, language };
    try {
      const id = submitted.id ?? saved?.id;
      const result = await action.run<SavedProgram>(
        "/workspace/snippets" + (id ? "/" + id : ""),
        id ? "PUT" : "POST",
        {
          title: (
            item.title +
            " · " +
            getEditorLanguage(language)!.label
          ).slice(0, 100),
          description:
            "Standalone program practice for this exercise. Local runs are unverified.",
          language: language.toUpperCase(),
          code: submitted.code,
          contentId: item.id,
          tags: ["program-practice"],
        },
        "Program saved privately to your account",
      );
      if (!result) return;
      setDraft((previous) => {
        const current = previous.buffers[submitted.language] ?? submitted;
        return {
          ...previous,
          buffers: {
            ...previous.buffers,
            [submitted.language]: {
              ...current,
              id: result.id,
              savedCode: submitted.code,
              hydrated: true,
              touched: current.code !== submitted.code,
              contentVersion: result.contentVersion,
            },
          },
        };
      });
    } finally {
      saving.current = false;
    }
  };
  if (
    user &&
    !buffer.touched &&
    !buffer.hydrated &&
    (catalogue.isPending || (saved && source.isPending))
  )
    return <Loading />;
  return (
    <section className="program-practice" aria-label="Program IDE">
      <div className="section-heading compact">
        <div>
          <h2>Program IDE</h2>
          <p className="small muted">
            Run a complete program with your own input. Each language keeps its
            draft.
          </p>
        </div>
      </div>
      {catalogue.isError && (
        <ErrorState error={catalogue.error} retry={() => catalogue.refetch()} />
      )}
      {source.isError && (
        <ErrorState error={source.error} retry={() => source.refetch()} />
      )}
      {buffer.contentVersion !== undefined &&
        buffer.contentVersion !== item.version && (
          <p className="draft-version">
            This saved program is linked to exercise version{" "}
            {buffer.contentVersion}; the current statement is version{" "}
            {item.version}. Your source was preserved.
          </p>
        )}
      <CodeWorkbench
        execution
        workspaceId={"program:" + item.id}
        language={language}
        filename={
          language === "java"
            ? "Main.java"
            : getEditorLanguage(language)!.filename
        }
        value={buffer.code}
        onChange={change}
        onLanguageChange={choose}
        onReset={() => change(getLanguageStarter(language))}
        onSave={user ? () => void save() : undefined}
        saveDisabled={action.busy || lookupBlocked || !buffer.code.trim()}
        ariaLabel="Source code"
        height="500px"
        statusText="Code 1 is a standalone program. Save program stores this language privately in your account; running it does not submit an exercise answer."
      />
      <div className="editor-actions">
        <button
          type="button"
          disabled={
            !user || action.busy || lookupBlocked || !buffer.code.trim()
          }
          onClick={() => void save()}
        >
          <Save size={14} />
          Save program
        </button>
      </div>
      {!user && (
        <p className="small muted">
          Programs stay in this browser tab. <Link to="/login">Sign in</Link> to
          save to your account, or download your source before signing in.
        </p>
      )}
      <p className="small muted">
        Local program output is unverified. Exercise answers and trusted
        submissions are separate.
      </p>
      <FormError message={storageError || action.error} />
    </section>
  );
}
