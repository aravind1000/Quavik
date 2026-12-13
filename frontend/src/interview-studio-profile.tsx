import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, Plus, Save, Trash2, Upload } from "lucide-react";
import { api, ApiError, refreshCsrf } from "./api";
import { Empty, ErrorState, Loading, useUnsaved } from "./ui";
import {
  studioRows,
  type StudioProfile,
  type StudioResume,
} from "./interview-studio-types";

type ProfileDraft = Pick<
  StudioProfile,
  | "summary"
  | "targetRole"
  | "yearsExperience"
  | "skills"
  | "experience"
  | "projects"
  | "education"
  | "approved"
>;
const blankProfile = (): ProfileDraft => ({
  summary: "",
  targetRole: "",
  yearsExperience: null,
  skills: [],
  experience: [],
  projects: [],
  education: [],
  approved: false,
});
const bodyOf = (profile: StudioProfile): ProfileDraft => ({
  summary: profile.summary,
  targetRole: profile.targetRole,
  yearsExperience: profile.yearsExperience,
  skills: profile.skills,
  experience: profile.experience,
  projects: profile.projects,
  education: profile.education,
  approved: profile.approved,
});
function CommaList({
  value,
  onChange,
  max,
}: {
  value: string[];
  onChange: (value: string[]) => void;
  max: number;
}) {
  const [text, setText] = useState(value.join(", "));
  return (
    <input
      value={text}
      maxLength={max * 82}
      onChange={(event) => {
        const next = event.target.value;
        setText(next);
        onChange(
          next
            .split(",")
            .map((item) => item.trim())
            .filter(Boolean),
        );
      }}
    />
  );
}
export function StudioProfilePanel({
  ownerId,
  onDirtyChange,
}: {
  ownerId: string;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [selected, setSelected] = useState<StudioProfile | "new" | null>(null),
    [dirty, setDirty] = useState(false),
    [uploading, setUploading] = useState(false),
    [error, setError] = useState("");
  const file = useRef<HTMLInputElement>(null),
    upload = useRef<AbortController | null>(null),
    mounted = useRef(true),
    pollStarted = useRef(Date.now());
  const client = useQueryClient();
  const profiles = useQuery({
    queryKey: ["studio-profiles", ownerId],
    queryFn: async () =>
      studioRows(
        await api<StudioProfile[] | { items: StudioProfile[] }>(
          "/interview-studio/profiles",
        ),
      ),
    retry: false,
  });
  const resumes = useQuery({
    queryKey: ["studio-resumes", ownerId],
    queryFn: async () =>
      studioRows(
        await api<{ items: StudioResume[] }>("/interview-studio/resumes"),
      ),
    retry: false,
    refetchInterval: (query) =>
      Date.now() - pollStarted.current < 120000 &&
      query.state.data?.some((resume) =>
        ["QUEUED", "PARSING"].includes(resume.status),
      )
        ? 3000
        : false,
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      upload.current?.abort();
    };
  }, []);
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);
  function choose(profile: StudioProfile | "new") {
    if (
      !dirty ||
      window.confirm(
        "Discard unsaved profile edits before opening another profile?",
      )
    ) {
      setSelected(profile);
      setDirty(false);
    }
  }
  async function uploadResume() {
    const selectedFile = file.current?.files?.[0];
    if (!selectedFile || uploading) return;
    setError("");
    if (
      !/\.(pdf|docx)$/i.test(selectedFile.name) ||
      selectedFile.size > 2097152 ||
      !selectedFile.size
    ) {
      setError(
        "Choose a nonempty PDF or DOCX file up to2MiB. Scanned PDFs need a text version; OCR is not available.",
      );
      return;
    }
    setUploading(true);
    const controller = new AbortController();
    upload.current = controller;
    try {
      const token = await refreshCsrf(),
        form = new FormData();
      form.append("file", selectedFile);
      const timeout = window.setTimeout(() => controller.abort(), 35000);
      let response: Response;
      try {
        response = await fetch("/api/interview-studio/resumes", {
          method: "POST",
          credentials: "same-origin",
          headers: token ? { [token.headerName]: token.token } : {},
          body: form,
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeout);
      }
      const result = await response.json();
      if (!response.ok)
        throw new ApiError(
          result?.message ?? "Resume upload did not complete.",
          response.status,
        );
      pollStarted.current = Date.now();
      await Promise.all([
        client.invalidateQueries({ queryKey: ["studio-resumes", ownerId] }),
        client.invalidateQueries({ queryKey: ["studio-profiles", ownerId] }),
      ]);
      if (file.current) file.current.value = "";
    } catch (failure) {
      if (mounted.current)
        setError(
          failure instanceof Error
            ? failure.message
            : "Upload interrupted. Check the saved resume list before uploading again.",
        );
    } finally {
      if (mounted.current) setUploading(false);
    }
  }
  async function resumeAction(
    resume: StudioResume,
    action: "delete" | "retry",
  ) {
    if (
      action === "delete" &&
      !window.confirm(
        "Delete this private resume upload and extracted text? Review any linked profile separately.",
      )
    )
      return;
    setError("");
    try {
      await api(
        `/interview-studio/resumes/${encodeURIComponent(resume.id)}${action === "retry" ? "/retry" : ""}`,
        action === "delete" ? "DELETE" : "POST",
        action === "retry" ? {} : undefined,
      );
      pollStarted.current = Date.now();
      await client.invalidateQueries({ queryKey: ["studio-resumes", ownerId] });
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "The resume action failed.",
      );
    }
  }
  return (
    <div className="is-profile-layout">
      <section className="is-panel">
        <div className="is-section-heading">
          <h2>Your private practice profile</h2>
          <button type="button" onClick={() => choose("new")}>
            <Plus size={14} /> New profile
          </button>
        </div>
        <p>
          Use an uploaded resume or write your own profile. Review and
          explicitly approve every fact before an interview can use it. You can
          also skip a profile entirely.
        </p>
        {profiles.isPending ? (
          <Loading />
        ) : profiles.isError ? (
          <ErrorState error={profiles.error} retry={profiles.refetch} />
        ) : (
          <div className="is-profile-list">
            {profiles.data.map((profile) => (
              <button
                type="button"
                key={profile.id}
                aria-pressed={selected !== "new" && selected?.id === profile.id}
                onClick={() => choose(profile)}
              >
                <UserProfileLabel profile={profile} />
              </button>
            ))}
            {!profiles.data.length && (
              <Empty title="No profile yet">
                A profile is optional. Missing details are not invented.
              </Empty>
            )}
          </div>
        )}
        {selected && (
          <ProfileEditor
            key={selected === "new" ? "new" : selected.id}
            ownerId={ownerId}
            original={selected === "new" ? null : selected}
            onDirty={setDirty}
            onSaved={setSelected}
          />
        )}
      </section>
      <aside className="is-panel">
        <h2>
          <Upload size={17} /> Add a resume
        </h2>
        <p>
          PDF or DOCX, up to 2 MiB. PDF limit: 20 pages. Text extraction is
          private; it does not approve a profile or contact an employer.
        </p>
        <label>
          Resume file
          <input
            ref={file}
            type="file"
            accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            disabled={uploading}
          />
        </label>
        <button
          type="button"
          disabled={uploading}
          onClick={() => void uploadResume()}
        >
          {uploading ? "Uploading…" : "Upload private resume"}
        </button>
        {error && (
          <p className="is-error" role="alert">
            {error}
          </p>
        )}
        {resumes.isPending ? (
          <Loading />
        ) : resumes.isError ? (
          <ErrorState error={resumes.error} retry={resumes.refetch} />
        ) : (
          <div className="is-resume-list">
            {resumes.data.map((resume) => (
              <article key={resume.id}>
                <strong>
                  <FileText size={14} />
                  {resume.fileName}
                </strong>
                <span>{resume.status.toLowerCase().replaceAll("_", " ")}</span>
                <progress
                  max={100}
                  value={resume.progress}
                  aria-label={`Extraction progress for ${resume.fileName}`}
                />
                <p>
                  {resume.status === "FAILED"
                    ? `Extraction failed${resume.errorCode ? ` (${resume.errorCode})` : ""}. Your interview has not used this upload.`
                    : resume.status === "REVIEW_REQUIRED"
                      ? "Extraction finished. Review the resulting profile before approving it."
                      : "The server is extracting text; the progress above is server-reported."}
                </p>
                {resume.profileId && (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const profile = await api<StudioProfile>(
                          `/interview-studio/profiles/${encodeURIComponent(resume.profileId!)}`,
                        );
                        choose(profile);
                      } catch (failure) {
                        setError(
                          failure instanceof Error
                            ? failure.message
                            : "Profile unavailable.",
                        );
                      }
                    }}
                  >
                    Review extracted profile
                  </button>
                )}
                {resume.extractedText && (
                  <details>
                    <summary>Private extracted text</summary>
                    <pre>{resume.extractedText}</pre>
                  </details>
                )}
                <div className="is-action-row">
                  {resume.status === "FAILED" && (
                    <button
                      type="button"
                      onClick={() => void resumeAction(resume, "retry")}
                    >
                      Retry extraction
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void resumeAction(resume, "delete")}
                  >
                    <Trash2 size={13} /> Delete upload
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </aside>
    </div>
  );
}
function UserProfileLabel({ profile }: { profile: StudioProfile }) {
  return (
    <>
      <strong>{profile.targetRole || "Untitled practice profile"}</strong>
      <small>
        {profile.approved ? "Approved facts" : "Review required"} · version
        {profile.version}
      </small>
    </>
  );
}
function ProfileEditor({
  ownerId,
  original,
  onDirty,
  onSaved,
}: {
  ownerId: string;
  original: StudioProfile | null;
  onDirty: (dirty: boolean) => void;
  onSaved: (profile: StudioProfile) => void;
}) {
  const [baseline, setBaseline] = useState(original),
    [draft, setDraft] = useState<ProfileDraft>(() =>
      original ? bodyOf(original) : blankProfile(),
    ),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const client = useQueryClient();
  const dirty =
    JSON.stringify(draft) !==
    JSON.stringify(baseline ? bodyOf(baseline) : blankProfile());
  useUnsaved(dirty);
  useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);
  const change = <K extends keyof ProfileDraft>(
    key: K,
    value: ProfileDraft[K],
  ) =>
    setDraft((previous) => ({
      ...previous,
      [key]: value,
      ...(key !== "approved" ? { approved: false } : {}),
    }));
  async function save() {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    const body = {
      ...draft,
      ...(baseline ? { expectedVersion: baseline.version } : {}),
    };
    try {
      const saved = await api<StudioProfile>(
        "/interview-studio/profiles" +
          (baseline ? `/${encodeURIComponent(baseline.id)}` : ""),
        baseline ? "PUT" : "POST",
        body,
      );
      setBaseline(saved);
      setDraft(bodyOf(saved));
      onSaved(saved);
      setNotice(
        saved.approved
          ? "Approved profile saved. Only these reviewed facts can be used."
          : "Private draft saved. Approval is still required before use.",
      );
      await client.invalidateQueries({
        queryKey: ["studio-profiles", ownerId],
      });
    } catch (failure) {
      setError(
        (failure instanceof Error ? failure.message : "Profile save failed.") +
          " Your edits remain in this form.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="is-profile-editor"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <h3>{baseline ? "Review profile facts" : "Write a profile"}</h3>
      <fieldset disabled={busy}>
        <label>
          Target role
          <input
            maxLength={120}
            value={draft.targetRole}
            onChange={(event) => change("targetRole", event.target.value)}
          />
        </label>
        <label>
          Years of experience
          <input
            type="number"
            min={0}
            max={80}
            step={0.5}
            value={draft.yearsExperience ?? ""}
            onChange={(event) =>
              change(
                "yearsExperience",
                event.target.value === "" ? null : Number(event.target.value),
              )
            }
          />
        </label>
        <label>
          Profile summary
          <textarea
            maxLength={3000}
            rows={5}
            value={draft.summary}
            onChange={(event) => change("summary", event.target.value)}
          />
        </label>
        <label>
          Skills (comma-separated)
          <CommaList
            value={draft.skills}
            max={40}
            onChange={(value) => change("skills", value)}
          />
        </label>
        <h4>Experience</h4>
        {draft.experience.map((entry, index) => (
          <div className="is-repeatable" key={index}>
            <label>
              Role
              <input
                maxLength={200}
                value={entry.role}
                onChange={(event) =>
                  change(
                    "experience",
                    draft.experience.map((row, position) =>
                      position === index
                        ? { ...row, role: event.target.value }
                        : row,
                    ),
                  )
                }
              />
            </label>
            <label>
              Organization
              <input
                maxLength={200}
                value={entry.organization}
                onChange={(event) =>
                  change(
                    "experience",
                    draft.experience.map((row, position) =>
                      position === index
                        ? { ...row, organization: event.target.value }
                        : row,
                    ),
                  )
                }
              />
            </label>
            <label>
              Experience details
              <textarea
                maxLength={2000}
                value={entry.description}
                onChange={(event) =>
                  change(
                    "experience",
                    draft.experience.map((row, position) =>
                      position === index
                        ? { ...row, description: event.target.value }
                        : row,
                    ),
                  )
                }
              />
            </label>
            <button
              type="button"
              onClick={() =>
                change(
                  "experience",
                  draft.experience.filter((_, position) => index !== position),
                )
              }
            >
              Remove experience {index + 1}
            </button>
          </div>
        ))}
        <button
          type="button"
          disabled={draft.experience.length >= 12}
          onClick={() =>
            change("experience", [
              ...draft.experience,
              { role: "", organization: "", description: "" },
            ])
          }
        >
          Add experience
        </button>
        <h4>Projects</h4>
        {draft.projects.map((entry, index) => (
          <div className="is-repeatable" key={index}>
            <label>
              Project name
              <input
                maxLength={200}
                value={entry.name}
                onChange={(event) =>
                  change(
                    "projects",
                    draft.projects.map((row, position) =>
                      position === index
                        ? { ...row, name: event.target.value }
                        : row,
                    ),
                  )
                }
              />
            </label>
            <label>
              Project details
              <textarea
                maxLength={2000}
                value={entry.description}
                onChange={(event) =>
                  change(
                    "projects",
                    draft.projects.map((row, position) =>
                      position === index
                        ? { ...row, description: event.target.value }
                        : row,
                    ),
                  )
                }
              />
            </label>
            <label>
              Project technologies
              <CommaList
                value={entry.technologies}
                max={20}
                onChange={(value) =>
                  change(
                    "projects",
                    draft.projects.map((row, position) =>
                      position === index
                        ? {
                            ...row,
                            technologies: value,
                          }
                        : row,
                    ),
                  )
                }
              />
            </label>
            <button
              type="button"
              onClick={() =>
                change(
                  "projects",
                  draft.projects.filter((_, position) => index !== position),
                )
              }
            >
              Remove project {index + 1}
            </button>
          </div>
        ))}
        <button
          type="button"
          disabled={draft.projects.length >= 12}
          onClick={() =>
            change("projects", [
              ...draft.projects,
              { name: "", description: "", technologies: [] },
            ])
          }
        >
          Add project
        </button>
        <h4>Education</h4>
        {draft.education.map((entry, index) => (
          <div className="is-repeatable" key={index}>
            <label>
              Qualification
              <input
                maxLength={200}
                value={entry.qualification}
                onChange={(event) =>
                  change(
                    "education",
                    draft.education.map((row, position) =>
                      position === index
                        ? { ...row, qualification: event.target.value }
                        : row,
                    ),
                  )
                }
              />
            </label>
            <label>
              Institution
              <input
                maxLength={200}
                value={entry.institution}
                onChange={(event) =>
                  change(
                    "education",
                    draft.education.map((row, position) =>
                      position === index
                        ? { ...row, institution: event.target.value }
                        : row,
                    ),
                  )
                }
              />
            </label>
            <button
              type="button"
              onClick={() =>
                change(
                  "education",
                  draft.education.filter((_, position) => index !== position),
                )
              }
            >
              Remove education {index + 1}
            </button>
          </div>
        ))}
        <button
          type="button"
          disabled={draft.education.length >= 12}
          onClick={() =>
            change("education", [
              ...draft.education,
              { qualification: "", institution: "" },
            ])
          }
        >
          Add education
        </button>
        <label className="is-check">
          <input
            type="checkbox"
            checked={draft.approved}
            onChange={(event) => change("approved", event.target.checked)}
          />
          I have reviewed every fact above and approve this profile for
          interview use.
        </label>
        <p className="is-small">
          Editing a fact clears approval until you review it again. No missing
          experience or qualification is inferred.
        </p>
        <button className="primary" type="submit" disabled={busy || !dirty}>
          <Save size={14} /> {busy ? "Saving profile…" : "Save profile"}
        </button>
      </fieldset>
      {error && (
        <p role="alert" className="is-error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="is-notice">
          {notice}
        </p>
      )}
    </form>
  );
}
