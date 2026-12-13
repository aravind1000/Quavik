import { lazy, Suspense, useState, type ReactNode } from "react";
import {
  ArrowDown,
  ArrowUp,
  Code2,
  Eye,
  FileText,
  Plus,
  Trash2,
} from "lucide-react";
import { Badge, Field, FormError, Markdown } from "./ui";
import { incidentNarrative } from "./incident-narrative";
import {
  CONTENT_KINDS,
  INCIDENT_STEPS,
  moveItem,
  patchContent,
  type AdminRecord,
} from "./admin-model";

const CodeEditor = lazy(() =>
  import("./code-workbench").then((module) => ({
    default: module.CodeWorkbench,
  })),
);
function ReferencePreflight({
  value,
  onChange,
  disabled,
}: {
  value: AdminRecord;
  onChange: (code: string) => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="studio-reference-preflight">
      <div className="studio-callout">
        Local preflight is LOCAL_UNVERIFIED. It runs in the separate browser
        practice origin and never awards trusted verification or substitutes for
        the offline release checks.
      </div>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Code2 size={15} />
        {open ? "Close reference preflight" : "Open reference preflight"}
      </button>
      {open && (
        <Suspense
          fallback={<p role="status">Loading local practice controls…</p>}
        >
          <CodeEditor
            execution
            workspaceId={"reference-preflight:" + value.id}
            ariaLabel="Reference preflight source"
            filename={value.kind === "SQL" ? "reference.sql" : "Solution.java"}
            height="360px"
            readOnly={disabled}
            allowScratchTabs={false}
            language={value.kind === "SQL" ? "sql" : "java"}
            value={value.referenceCode ?? ""}
            onChange={onChange}
            schema={value.kind === "SQL" ? value.schema : undefined}
            samples={(value.evaluationCases?.length
              ? value.evaluationCases
              : (value.examples ?? [])
            ).slice(0, 8)}
            statusText="Reference authoring · local preflight never awards verification. Save the content draft to persist changes."
          />
        </Suspense>
      )}
    </div>
  );
}

export function StudioSection({
  title,
  description,
  children,
  open = true,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  open?: boolean;
}) {
  return (
    <details className="studio-form-section" open={open}>
      <summary>
        <span>{title}</span>
        {description && <small>{description}</small>}
      </summary>
      <div className="studio-section-fields">{children}</div>
    </details>
  );
}

export function ReorderButtons({
  index,
  count,
  label,
  onMove,
  onRemove,
}: {
  index: number;
  count: number;
  label: string;
  onMove: (direction: -1 | 1) => void;
  onRemove: () => void;
}) {
  return (
    <div className="studio-row-actions">
      <button
        type="button"
        className="icon-button"
        aria-label={`Move ${label} up`}
        disabled={!index}
        onClick={() => onMove(-1)}
      >
        <ArrowUp size={15} />
      </button>
      <button
        type="button"
        className="icon-button"
        aria-label={`Move ${label} down`}
        disabled={index === count - 1}
        onClick={() => onMove(1)}
      >
        <ArrowDown size={15} />
      </button>
      <button
        type="button"
        className="icon-button danger"
        aria-label={`Remove ${label}`}
        onClick={onRemove}
      >
        <Trash2 size={15} />
      </button>
    </div>
  );
}

export function StringRepeater({
  label,
  values,
  onChange,
  hint,
  multiline = false,
  max = 100,
}: {
  label: string;
  values: string[];
  onChange: (values: string[]) => void;
  hint?: string;
  multiline?: boolean;
  max?: number;
}) {
  return (
    <div className="studio-repeater">
      <div className="studio-field-heading">
        <div>
          <h4>{label}</h4>
          {hint && <p>{hint}</p>}
        </div>
        <span>{values.length}</span>
      </div>
      {values.map((value, index) => (
        <div className="studio-repeat-row" key={index}>
          <Field label={`${label} ${index + 1}`}>
            {multiline ? (
              <textarea
                rows={3}
                value={value}
                maxLength={20000}
                onChange={(event) =>
                  onChange(
                    values.map((item, i) =>
                      i === index ? event.target.value : item,
                    ),
                  )
                }
              />
            ) : (
              <input
                value={value}
                maxLength={2000}
                onChange={(event) =>
                  onChange(
                    values.map((item, i) =>
                      i === index ? event.target.value : item,
                    ),
                  )
                }
              />
            )}
          </Field>
          <ReorderButtons
            index={index}
            count={values.length}
            label={`${label.toLowerCase()} ${index + 1}`}
            onMove={(direction) => onChange(moveItem(values, index, direction))}
            onRemove={() => onChange(values.filter((_, i) => i !== index))}
          />
        </div>
      ))}
      <button
        type="button"
        className="studio-add"
        disabled={values.length >= max}
        onClick={() => onChange([...values, ""])}
      >
        <Plus size={15} />
        Add {label.toLowerCase().replace(/s$/, "")}
      </button>
    </div>
  );
}

function MarkdownField({
  label,
  value,
  onChange,
  hint,
  rows = 10,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  rows?: number;
}) {
  const [preview, setPreview] = useState(false);
  return (
    <div className="studio-markdown">
      <div className="studio-field-heading">
        <span>{label}</span>
        <button
          type="button"
          className="studio-text-button"
          aria-pressed={preview}
          onClick={() => setPreview(!preview)}
        >
          {preview ? <FileText size={14} /> : <Eye size={14} />}
          {preview ? "Edit text" : "Preview Markdown"}
        </button>
      </div>
      {preview ? (
        <div className="studio-markdown-preview">
          <Markdown>{value || "*No content yet.*"}</Markdown>
        </div>
      ) : (
        <Field label={label} hint={hint}>
          <textarea
            rows={rows}
            value={value}
            maxLength={100000}
            onChange={(event) => onChange(event.target.value)}
          />
        </Field>
      )}
    </div>
  );
}

function CodeField({
  label,
  value,
  onChange,
  sql = false,
  disabled = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  sql?: boolean;
  disabled?: boolean;
}) {
  return (
    <div className="studio-code-field">
      <h4>
        <Code2 size={16} />
        {label}
      </h4>
      <Suspense fallback={<p role="status">Loading local code editor…</p>}>
        <CodeEditor
          workspaceId={"author:" + label}
          unavailableReason="Authoring source only. Save the content draft to persist it. Use the reviewed reference preflight or offline release checks to test a complete solution."
          ariaLabel={label}
          filename={sql ? "query.sql" : "Solution.java"}
          language={sql ? "sql" : "java"}
          value={value}
          onChange={onChange}
          height="300px"
          readOnly={disabled}
          statusText="Authoring only. Save a draft to persist this code; no evaluator runs in the admin application."
        />
      </Suspense>
    </div>
  );
}

export function SqlExpectedRows({
  rows,
  columns,
  onChange,
  label,
}: {
  rows: (string | number | null)[][];
  columns: string[];
  onChange: (rows: (string | number | null)[][]) => void;
  label: string;
}) {
  const count = columns.length || Math.max(1, ...rows.map((row) => row.length));
  const setCell = (
    rowIndex: number,
    columnIndex: number,
    value: string | number | null,
  ) =>
    onChange(
      rows.map((row, index) =>
        index === rowIndex
          ? row.map((cell, i) => (i === columnIndex ? value : cell))
          : row,
      ),
    );
  return (
    <div className="studio-sql-rows">
      <h4>{label}</h4>
      <p>
        Cell types are explicit. NULL, zero, and an empty string remain
        different values. Rows keep their authored order and duplicates.
      </p>
      {rows.map((row, rowIndex) => (
        <div className="studio-sql-result-row" key={rowIndex}>
          <div className="studio-field-heading">
            <h4>Expected row {rowIndex + 1}</h4>
            <ReorderButtons
              index={rowIndex}
              count={rows.length}
              label={`${label.toLowerCase()} row ${rowIndex + 1}`}
              onMove={(direction) =>
                onChange(moveItem(rows, rowIndex, direction))
              }
              onRemove={() => onChange(rows.filter((_, i) => i !== rowIndex))}
            />
          </div>
          {row.map((cell, columnIndex) => (
            <div className="studio-sql-cell" key={columnIndex}>
              <Field
                label={`${label} row ${rowIndex + 1} ${columns[columnIndex] || `column ${columnIndex + 1}`} type`}
              >
                <select
                  value={
                    cell === null
                      ? "null"
                      : typeof cell === "number"
                        ? "number"
                        : "string"
                  }
                  onChange={(event) =>
                    setCell(
                      rowIndex,
                      columnIndex,
                      event.target.value === "null"
                        ? null
                        : event.target.value === "number"
                          ? Number.isFinite(Number(cell))
                            ? Number(cell)
                            : 0
                          : String(cell ?? ""),
                    )
                  }
                >
                  <option value="string">Text</option>
                  <option value="number">Number</option>
                  <option value="null">NULL</option>
                </select>
              </Field>
              <Field
                label={`${label} row ${rowIndex + 1} ${columns[columnIndex] || `column ${columnIndex + 1}`} value`}
              >
                <input
                  disabled={cell === null}
                  type={typeof cell === "number" ? "number" : "text"}
                  step={typeof cell === "number" ? "any" : undefined}
                  value={cell ?? "NULL"}
                  onChange={(event) => {
                    const next =
                      typeof cell === "number"
                        ? Number(event.target.value)
                        : event.target.value;
                    if (typeof next === "number" && !Number.isFinite(next))
                      return;
                    setCell(rowIndex, columnIndex, next);
                  }}
                />
              </Field>
            </div>
          ))}
        </div>
      ))}
      <button
        type="button"
        className="studio-add"
        disabled={rows.length >= 100}
        onClick={() =>
          onChange([...rows, Array.from({ length: count }, () => "")])
        }
      >
        <Plus size={15} />
        Add expected row
      </button>
      {rows.some((row) => row.length !== count) && (
        <FormError message="Expected row widths must match the result column list. Remove and recreate mismatched rows after changing columns." />
      )}
    </div>
  );
}

export function AdminContentForm({
  value,
  onChange,
  catalogue = [],
  isNew = false,
  disabled = false,
}: {
  value: AdminRecord;
  onChange: (value: AdminRecord) => void;
  catalogue?: AdminRecord[];
  isNew?: boolean;
  disabled?: boolean;
}) {
  const [advanced, setAdvanced] = useState("");
  const [advancedError, setAdvancedError] = useState("");
  const set = (field: string, next: unknown) =>
    onChange(patchContent(value, { [field]: next }));
  const strings = (field: string) =>
    Array.isArray(value[field]) ? (value[field] as string[]) : [];
  const objects = (field: string) =>
    Array.isArray(value[field]) ? (value[field] as AdminRecord[]) : [];
  const updateObject = (field: string, index: number, patch: AdminRecord) =>
    set(
      field,
      objects(field).map((row, i) =>
        i === index ? { ...row, ...patch } : row,
      ),
    );
  const coding = value.kind === "DSA" || value.kind === "SQL";
  return (
    <fieldset className="studio-content-fields" disabled={disabled}>
      <StudioSection
        title="01 · Essentials"
        description="Stable identity, discovery, and access"
      >
        <div className="studio-form-grid">
          <Field label="Content title">
            <input
              required
              maxLength={180}
              value={value.title ?? ""}
              onChange={(event) => set("title", event.target.value)}
            />
          </Field>
          <Field
            label="Stable content ID"
            hint={
              isNew
                ? "Lowercase letters, numbers and hyphens. The ID cannot change after creation."
                : "Permanent links and learner evidence use this ID."
            }
          >
            <input
              required
              pattern="[a-z0-9][a-z0-9-]{1,99}"
              maxLength={100}
              readOnly={!isNew}
              value={value.id ?? ""}
              onChange={(event) => set("id", event.target.value)}
            />
          </Field>
          <Field label="Content type">
            <select
              disabled={!isNew || disabled}
              value={value.kind}
              onChange={(event) => set("kind", event.target.value)}
            >
              {CONTENT_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {
                    {
                      DSA: "DSA exercise",
                      SQL: "SQL exercise",
                      DESIGN: "Design exercise",
                      INCIDENT: "Incident lab",
                    }[kind]
                  }
                </option>
              ))}
            </select>
          </Field>
          <Field label="Topic">
            <input
              required
              maxLength={100}
              value={value.topic ?? ""}
              onChange={(event) => set("topic", event.target.value)}
            />
          </Field>
          <Field label="Difficulty">
            <select
              value={value.difficulty ?? "Easy"}
              onChange={(event) => set("difficulty", event.target.value)}
            >
              {["Easy", "Medium", "Hard"].map((option) => (
                <option key={option}>{option}</option>
              ))}
            </select>
          </Field>
          <Field label="Estimated minutes">
            <input
              type="number"
              required
              min={1}
              max={1440}
              value={value.minutes ?? 20}
              onChange={(event) => set("minutes", Number(event.target.value))}
            />
          </Field>
          <Field label="Access">
            <select
              value={value.access ?? "FREE"}
              onChange={(event) => set("access", event.target.value)}
            >
              <option value="FREE">Free</option>
              <option value="PACK">Incident pack entitlement</option>
            </select>
          </Field>
          <Field
            label="Catalogue order"
            hint="Applied with the separate Update order action after saving."
          >
            <input
              type="number"
              min={0}
              max={100000}
              value={value.sortOrder ?? 1000}
              onChange={(event) => set("sortOrder", Number(event.target.value))}
            />
          </Field>
        </div>
        <Field
          label="Short summary"
          hint="A clear description for the catalogue card."
        >
          <textarea
            required
            rows={3}
            maxLength={2000}
            value={value.summary ?? ""}
            onChange={(event) => set("summary", event.target.value)}
          />
        </Field>
        <div className="studio-prerequisites">
          <h4>Recommended prerequisites</h4>
          <p>
            Recommendations guide learners without permanently locking the
            roadmap.
          </p>
          <div className="studio-selected-tags">
            {strings("prerequisites").map((id) => (
              <button
                type="button"
                key={id}
                onClick={() =>
                  set(
                    "prerequisites",
                    strings("prerequisites").filter((item) => item !== id),
                  )
                }
                aria-label={`Remove prerequisite ${id}`}
              >
                {catalogue.find((item) => item.id === id)?.title ?? id}
                <span aria-hidden="true">×</span>
              </button>
            ))}
          </div>
          <Field label="Add a prerequisite">
            <select
              value=""
              onChange={(event) => {
                if (event.target.value)
                  set("prerequisites", [
                    ...strings("prerequisites"),
                    event.target.value,
                  ]);
              }}
            >
              <option value="">Choose content…</option>
              {catalogue
                .filter(
                  (item) =>
                    item.kind !== "LESSON" &&
                    item.id !== value.id &&
                    !strings("prerequisites").includes(item.id),
                )
                .map((item) => (
                  <option value={item.id} key={item.id}>
                    {item.title} · {item.kind}
                  </option>
                ))}
            </select>
          </Field>
        </div>
      </StudioSection>
      <StudioSection
        title={
          value.kind === "LESSON" ? "02 · Lesson" : "02 · Learning content"
        }
        description="Original Markdown with a safe learner preview"
      >
        {value.kind === "LESSON" && (
          <div className="studio-callout">
            Include an original explanation, worked code example, common
            misconception, and related exercises. Use fenced code blocks in the
            lesson.
          </div>
        )}
        <MarkdownField
          label={
            value.kind === "LESSON"
              ? "Lesson content"
              : "Problem / incident statement"
          }
          value={value.body ?? ""}
          onChange={(next) => set("body", next)}
          hint="Markdown supports headings, lists, tables and fenced code. Embedded HTML is not rendered."
          rows={16}
        />
        {value.kind === "DSA" && (
          <StringRepeater
            label="Constraints"
            values={
              typeof value.constraints === "string"
                ? [value.constraints]
                : strings("constraints")
            }
            onChange={(next) =>
              set(
                "constraints",
                typeof value.constraints === "string" && next.length === 1
                  ? next[0]
                  : next,
              )
            }
          />
        )}
      </StudioSection>
      {coding && (
        <StudioSection
          title="03 · Coding workspace"
          description={
            value.kind === "SQL"
              ? "Schema, query contract, starter, and reference"
              : "Java 21 starter and reviewed reference"
          }
        >
          {value.kind === "SQL" && (
            <>
              <Field label="Table / schema description">
                <textarea
                  rows={4}
                  value={value.schemaDescription ?? ""}
                  onChange={(event) =>
                    set("schemaDescription", event.target.value)
                  }
                />
              </Field>
              <CodeField
                label="Table definitions (DDL)"
                sql
                value={value.sqlDDL ?? value.schema ?? ""}
                onChange={(next) =>
                  onChange(
                    patchContent(value, {
                      sqlDDL: next,
                      schema:
                        next +
                        "\n\n-- Synthetic rows\n" +
                        (value.sqlSeed ?? ""),
                    }),
                  )
                }
                disabled={disabled}
              />
              <CodeField
                label="Visible synthetic seed rows"
                sql
                value={value.sqlSeed ?? ""}
                onChange={(next) =>
                  onChange(
                    patchContent(value, {
                      sqlSeed: next,
                      schema:
                        (value.sqlDDL ?? value.schema ?? "") +
                        "\n\n-- Synthetic rows\n" +
                        next,
                    }),
                  )
                }
                disabled={disabled}
              />
              <div className="studio-form-grid">
                <Field
                  label="Result ordering"
                  hint="State the required ORDER BY and column order."
                >
                  <textarea
                    rows={3}
                    value={value.ordering ?? ""}
                    onChange={(event) => set("ordering", event.target.value)}
                  />
                </Field>
                <Field label="Duplicate-row semantics">
                  <textarea
                    rows={3}
                    value={value.duplicateSemantics ?? ""}
                    onChange={(event) =>
                      set("duplicateSemantics", event.target.value)
                    }
                  />
                </Field>
              </div>
              <StringRepeater
                label="Result columns"
                values={strings("resultColumns")}
                onChange={(next) => set("resultColumns", next)}
              />
            </>
          )}
          <CodeField
            label="Starter code"
            sql={value.kind === "SQL"}
            value={value.starterCode ?? ""}
            onChange={(next) => set("starterCode", next)}
            disabled={disabled}
          />
          <CodeField
            label="Reviewed reference code"
            sql={value.kind === "SQL"}
            value={value.referenceCode ?? ""}
            onChange={(next) => set("referenceCode", next)}
            disabled={disabled}
          />
          {(value.kind === "DSA" || value.kind === "SQL") && (
            <ReferencePreflight
              value={value}
              onChange={(next) => set("referenceCode", next)}
              disabled={disabled}
            />
          )}
          <MarkdownField
            label="Reviewed solution explanation"
            value={value.solution ?? ""}
            onChange={(next) => set("solution", next)}
            rows={7}
          />
          <label className="studio-checkbox">
            <input
              type="checkbox"
              checked={value.referenceValidated === true}
              onChange={(event) =>
                set("referenceValidated", event.target.checked)
              }
            />
            <span>
              I ran the project’s offline reference checks for this version and
              reviewed the results.
              <small>
                This is an administrator attestation. Saving or checking this
                box does not execute code or award learner verification.
                Changing code, schema, or samples clears the attestation.
              </small>
            </span>
          </label>
        </StudioSection>
      )}
      {(coding || objects("examples").length > 0) && (
        <StudioSection
          title="Sample examples"
          description="Visible examples are separate from trusted evaluator tests"
        >
          {objects("examples").map((example, index) => (
            <div className="studio-repeat-card" key={index}>
              <div className="studio-field-heading">
                <h4>Example {index + 1}</h4>
                <ReorderButtons
                  index={index}
                  count={objects("examples").length}
                  label={`example ${index + 1}`}
                  onMove={(direction) =>
                    set(
                      "examples",
                      moveItem(objects("examples"), index, direction),
                    )
                  }
                  onRemove={() =>
                    set(
                      "examples",
                      objects("examples").filter((_, i) => i !== index),
                    )
                  }
                />
              </div>
              <div className="studio-form-grid">
                <Field label={`Example ${index + 1} input`}>
                  <textarea
                    rows={4}
                    value={
                      typeof example.input === "string"
                        ? example.input
                        : JSON.stringify(example.input ?? "")
                    }
                    onChange={(event) =>
                      updateObject("examples", index, {
                        input: event.target.value,
                      })
                    }
                  />
                </Field>
                <Field label={`Example ${index + 1} output`}>
                  <textarea
                    rows={4}
                    value={
                      typeof example.output === "string"
                        ? example.output
                        : JSON.stringify(example.output ?? "")
                    }
                    onChange={(event) =>
                      updateObject("examples", index, {
                        output: event.target.value,
                      })
                    }
                  />
                </Field>
              </div>
              <Field label={`Example ${index + 1} explanation`}>
                <textarea
                  rows={2}
                  value={example.explanation ?? ""}
                  onChange={(event) =>
                    updateObject("examples", index, {
                      explanation: event.target.value,
                    })
                  }
                />
              </Field>
            </div>
          ))}
          <button
            type="button"
            className="studio-add"
            onClick={() =>
              set("examples", [
                ...objects("examples"),
                { input: "", output: "", explanation: "" },
              ])
            }
          >
            <Plus size={15} />
            Add example
          </button>
        </StudioSection>
      )}
      {value.kind === "DSA" && (
        <StudioSection
          title="Private evaluation cases"
          description="Server-held release material — omitted from learner content responses"
        >
          <div className="studio-callout">
            Include normal, boundary, and adversarial cases; at least five are
            recommended. The local preflight checks up to eight visible-to-admin
            cases. Offline release validation and an isolated trusted evaluator
            remain separate.
          </div>
          {objects("evaluationCases").map((test, index) => (
            <div className="studio-repeat-card" key={index}>
              <div className="studio-field-heading">
                <h4>Private case {index + 1}</h4>
                <ReorderButtons
                  index={index}
                  count={objects("evaluationCases").length}
                  label={`private case ${index + 1}`}
                  onMove={(direction) =>
                    set(
                      "evaluationCases",
                      moveItem(objects("evaluationCases"), index, direction),
                    )
                  }
                  onRemove={() =>
                    set(
                      "evaluationCases",
                      objects("evaluationCases").filter((_, i) => i !== index),
                    )
                  }
                />
              </div>
              <div className="studio-form-grid">
                <Field label={`Private case ${index + 1} input`}>
                  <textarea
                    rows={4}
                    value={
                      typeof test.input === "string"
                        ? test.input
                        : JSON.stringify(test.input ?? "")
                    }
                    onChange={(event) =>
                      updateObject("evaluationCases", index, {
                        input: event.target.value,
                      })
                    }
                  />
                </Field>
                <Field label={`Private case ${index + 1} expected output`}>
                  <textarea
                    rows={4}
                    value={
                      typeof test.output === "string"
                        ? test.output
                        : JSON.stringify(test.output ?? "")
                    }
                    onChange={(event) =>
                      updateObject("evaluationCases", index, {
                        output: event.target.value,
                      })
                    }
                  />
                </Field>
              </div>
            </div>
          ))}
          <button
            type="button"
            className="studio-add"
            onClick={() =>
              set("evaluationCases", [
                ...objects("evaluationCases"),
                { input: "", output: "" },
              ])
            }
          >
            <Plus size={15} />
            Add private evaluation case
          </button>
        </StudioSection>
      )}
      {value.kind === "SQL" && (
        <StudioSection
          title="Private SQL evaluator fixtures"
          description="Independent synthetic seeds and typed expected results"
        >
          <div className="studio-callout">
            Each fixture starts with the table definitions above and its own
            synthetic seed. These private fixtures are exported for offline
            validation and are omitted from learner responses. Query submissions
            never run against the application database.
          </div>
          {objects("sqlEvaluatorCases").map((fixture, index) => (
            <div className="studio-repeat-card" key={index}>
              <div className="studio-field-heading">
                <h4>SQL fixture {index + 1}</h4>
                <ReorderButtons
                  index={index}
                  count={objects("sqlEvaluatorCases").length}
                  label={`SQL fixture ${index + 1}`}
                  onMove={(direction) =>
                    set(
                      "sqlEvaluatorCases",
                      moveItem(objects("sqlEvaluatorCases"), index, direction),
                    )
                  }
                  onRemove={() =>
                    set(
                      "sqlEvaluatorCases",
                      objects("sqlEvaluatorCases").filter(
                        (_, i) => i !== index,
                      ),
                    )
                  }
                />
              </div>
              <Field label={`SQL fixture ${index + 1} label`}>
                <input
                  maxLength={180}
                  value={fixture.label ?? ""}
                  onChange={(event) =>
                    updateObject("sqlEvaluatorCases", index, {
                      label: event.target.value,
                    })
                  }
                />
              </Field>
              <CodeField
                label={`SQL fixture ${index + 1} seed`}
                sql
                value={fixture.seed ?? ""}
                onChange={(next) =>
                  updateObject("sqlEvaluatorCases", index, { seed: next })
                }
                disabled={disabled}
              />
              <SqlExpectedRows
                label={`SQL fixture ${index + 1} expected results`}
                columns={strings("resultColumns")}
                rows={Array.isArray(fixture.rows) ? fixture.rows : []}
                onChange={(next) =>
                  updateObject("sqlEvaluatorCases", index, { rows: next })
                }
              />
            </div>
          ))}
          <button
            type="button"
            className="studio-add"
            onClick={() =>
              set("sqlEvaluatorCases", [
                ...objects("sqlEvaluatorCases"),
                { label: "", seed: "", rows: [] },
              ])
            }
          >
            <Plus size={15} />
            Add SQL fixture
          </button>
        </StudioSection>
      )}
      {(value.kind === "LESSON" ||
        value.kind === "INCIDENT" ||
        objects("checks").length > 0) && (
        <StudioSection
          title="Knowledge checks"
          description="Explicit answers and authored explanations"
        >
          {objects("checks").map((check, index) => (
            <div className="studio-repeat-card" key={index}>
              <div className="studio-field-heading">
                <h4>Check {index + 1}</h4>
                <ReorderButtons
                  index={index}
                  count={objects("checks").length}
                  label={`check ${index + 1}`}
                  onMove={(direction) =>
                    set("checks", moveItem(objects("checks"), index, direction))
                  }
                  onRemove={() =>
                    set(
                      "checks",
                      objects("checks").filter((_, i) => i !== index),
                    )
                  }
                />
              </div>
              <Field label={`Check ${index + 1} question`}>
                <textarea
                  rows={2}
                  value={check.question ?? ""}
                  onChange={(event) =>
                    updateObject("checks", index, {
                      question: event.target.value,
                    })
                  }
                />
              </Field>
              {(check.options ?? []).map(
                (option: string, optionIndex: number) => (
                  <Field
                    key={optionIndex}
                    label={`Check ${index + 1} option ${optionIndex + 1}`}
                  >
                    <input
                      value={option}
                      onChange={(event) =>
                        updateObject("checks", index, {
                          options: check.options.map(
                            (value: string, i: number) =>
                              i === optionIndex ? event.target.value : value,
                          ),
                        })
                      }
                    />
                  </Field>
                ),
              )}
              <div className="studio-form-grid">
                <Field label={`Check ${index + 1} correct option`}>
                  <select
                    value={check.answer ?? 0}
                    onChange={(event) =>
                      updateObject("checks", index, {
                        answer: Number(event.target.value),
                      })
                    }
                  >
                    {(check.options ?? []).map((_: string, i: number) => (
                      <option value={i} key={i}>
                        Option {i + 1}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={`Check ${index + 1} answer explanation`}>
                  <textarea
                    rows={3}
                    value={check.explanation ?? ""}
                    onChange={(event) =>
                      updateObject("checks", index, {
                        explanation: event.target.value,
                      })
                    }
                  />
                </Field>
              </div>
            </div>
          ))}
          <button
            type="button"
            className="studio-add"
            onClick={() =>
              set("checks", [
                ...objects("checks"),
                {
                  question: "",
                  options: ["", "", "", ""],
                  answer: 0,
                  explanation: "",
                },
              ])
            }
          >
            <Plus size={15} />
            Add knowledge check
          </button>
        </StudioSection>
      )}
      {(value.kind === "INCIDENT" || coding || strings("hints").length > 0) && (
        <StudioSection
          title="Progressive hints"
          description="Start with direction, then reveal the mechanism"
        >
          <StringRepeater
            label="Hints"
            values={strings("hints")}
            onChange={(next) => set("hints", next)}
            multiline
            hint={
              value.kind === "INCIDENT"
                ? "Incident publication requires at least three progressively revealing hints."
                : undefined
            }
          />
        </StudioSection>
      )}
      {value.kind === "INCIDENT" && (
        <StudioSection
          title="Incident investigation"
          description="Synthetic evidence, permitted files, and objective boundaries"
        >
          <Field label="Fictional support ticket">
            <textarea
              rows={4}
              value={value.ticket ?? ""}
              onChange={(event) => set("ticket", event.target.value)}
            />
          </Field>
          <div className="studio-form-grid">
            <Field label="Application overview">
              <textarea
                rows={4}
                value={value.overview ?? ""}
                onChange={(event) => set("overview", event.target.value)}
              />
            </Field>
            <Field label="Observed symptom">
              <textarea
                rows={4}
                value={value.symptom ?? ""}
                onChange={(event) => set("symptom", event.target.value)}
              />
            </Field>
            <Field label="Intended baseline failure">
              <textarea
                rows={4}
                value={value.baselineFailure ?? ""}
                onChange={(event) => set("baselineFailure", event.target.value)}
              />
            </Field>
            <Field
              label="Reference guarantee / acceptance criteria"
              hint="Shown to learners as the fix acceptance criteria. Keep solution code in the protected reference fields."
            >
              <textarea
                rows={4}
                value={value.referenceGuarantee ?? ""}
                onChange={(event) =>
                  set("referenceGuarantee", event.target.value)
                }
              />
            </Field>
          </div>
          <div className="studio-field-heading">
            <h4>Scenario evidence</h4>
            <Badge>Static, synthetic</Badge>
          </div>
          {objects("evidence").map((evidence, index) => (
            <div className="studio-repeat-card" key={index}>
              <div className="studio-field-heading">
                <h4>Evidence {index + 1}</h4>
                <ReorderButtons
                  index={index}
                  count={objects("evidence").length}
                  label={`evidence ${index + 1}`}
                  onMove={(direction) =>
                    set(
                      "evidence",
                      moveItem(objects("evidence"), index, direction),
                    )
                  }
                  onRemove={() =>
                    set(
                      "evidence",
                      objects("evidence").filter((_, i) => i !== index),
                    )
                  }
                />
              </div>
              <Field label={`Evidence ${index + 1} label`}>
                <input
                  value={evidence.label ?? ""}
                  onChange={(event) =>
                    updateObject("evidence", index, {
                      label: event.target.value,
                    })
                  }
                />
              </Field>
              <Field label={`Evidence ${index + 1} text`}>
                <textarea
                  rows={5}
                  value={evidence.text ?? ""}
                  onChange={(event) =>
                    updateObject("evidence", index, {
                      text: event.target.value,
                    })
                  }
                />
              </Field>
            </div>
          ))}
          <button
            type="button"
            className="studio-add"
            onClick={() =>
              set("evidence", [
                ...objects("evidence"),
                { label: "Scenario evidence — synthetic, static", text: "" },
              ])
            }
          >
            <Plus size={15} />
            Add evidence
          </button>
          <StringRepeater
            label="Permitted files"
            values={strings("allowedFiles")}
            onChange={(next) => set("allowedFiles", next)}
            hint="Relative source paths only. Authored starter and reference bundles must be installed separately by the project maintainer; this form cannot upload executable archives."
          />
          <div className="studio-incident-stages">
            <h4>Nine investigation stages</h4>
            {INCIDENT_STEPS.map((stage, index) => (
              <Field key={stage} label={`${index + 1}. ${stage}`}>
                <textarea
                  rows={2}
                  value={strings("steps")[index] ?? ""}
                  onChange={(event) => {
                    const steps = INCIDENT_STEPS.map(
                      (_, i) => strings("steps")[i] ?? "",
                    );
                    steps[index] = event.target.value;
                    set("steps", steps);
                  }}
                />
              </Field>
            ))}
          </div>
          <Field label="Repository instructions">
            <textarea
              rows={4}
              value={
                typeof value.repositoryInstructions === "string"
                  ? value.repositoryInstructions
                  : ""
              }
              onChange={(event) =>
                set("repositoryInstructions", event.target.value)
              }
            />
          </Field>
        </StudioSection>
      )}
      {(value.kind === "DESIGN" || value.kind === "INCIDENT") && (
        <StudioSection
          title="Review and follow-up"
          description="Authored guidance, with transparent subjective self-review"
        >
          <StringRepeater
            label="Review criteria"
            values={strings("rubric")}
            onChange={(next) => set("rubric", next)}
            multiline
          />
          {value.kind === "INCIDENT" && (
            <StringRepeater
              label="Interview questions"
              values={strings("questions")}
              onChange={(next) => set("questions", next)}
              multiline
            />
          )}
          <MarkdownField
            label="Reference design / fix explanation"
            value={value.solution ?? ""}
            onChange={(next) => set("solution", next)}
            rows={8}
          />
          <Field label="Follow-up constraint">
            <textarea
              rows={5}
              value={value.followUp ?? ""}
              onChange={(event) => set("followUp", event.target.value)}
            />
          </Field>
          <div className="studio-callout">
            A rubric supports self-review. It is not a deterministic design
            grade, production certification, or trusted test result.
          </div>
        </StudioSection>
      )}
      <StudioSection
        title="Attributed learning resources"
        description="Optional real links with clear attribution"
        open={false}
      >
        {objects("resources").map((resource, index) => (
          <div className="studio-repeat-card" key={index}>
            <div className="studio-form-grid">
              <Field label={`Resource ${index + 1} title`}>
                <input
                  value={resource.title ?? resource.label ?? ""}
                  onChange={(event) =>
                    updateObject("resources", index, {
                      title: event.target.value,
                    })
                  }
                />
              </Field>
              <Field label={`Resource ${index + 1} URL`}>
                <input
                  type="url"
                  value={resource.url ?? ""}
                  onChange={(event) =>
                    updateObject("resources", index, {
                      url: event.target.value,
                    })
                  }
                />
              </Field>
            </div>
            <button
              type="button"
              className="studio-text-button danger"
              onClick={() =>
                set(
                  "resources",
                  objects("resources").filter((_, i) => i !== index),
                )
              }
            >
              Remove resource
            </button>
          </div>
        ))}
        <button
          type="button"
          className="studio-add"
          onClick={() =>
            set("resources", [...objects("resources"), { title: "", url: "" }])
          }
        >
          <Plus size={15} />
          Add resource
        </button>
      </StudioSection>
      <details
        className="studio-form-section studio-advanced"
        onToggle={(event) => {
          if (event.currentTarget.open && !advanced)
            setAdvanced(JSON.stringify(value, null, 2));
        }}
      >
        <summary>
          <span>Advanced structured fields</span>
          <small>Optional JSON for fields not yet exposed above</small>
        </summary>
        <div className="studio-section-fields">
          <p>
            All fields are preserved by the friendly form. Applying JSON
            replaces this draft explicitly. Keep its stable ID and version; the
            server validates publication.
          </p>
          <Field label="Advanced content JSON">
            <textarea
              className="studio-json"
              rows={16}
              value={advanced}
              onChange={(event) => setAdvanced(event.target.value)}
            />
          </Field>
          <FormError message={advancedError} />
          <div className="studio-actions">
            <button
              type="button"
              onClick={() => {
                setAdvanced(JSON.stringify(value, null, 2));
                setAdvancedError("");
              }}
            >
              Refresh from form
            </button>
            <button
              type="button"
              onClick={() => {
                try {
                  const parsed = JSON.parse(advanced);
                  if (
                    !parsed ||
                    Array.isArray(parsed) ||
                    typeof parsed !== "object"
                  )
                    throw new Error("Content must be an object.");
                  if (!isNew && parsed.id !== value.id)
                    throw new Error("The stable content ID cannot change.");
                  onChange(patchContent(value, parsed));
                  setAdvancedError("");
                } catch (error) {
                  setAdvancedError(
                    error instanceof Error ? error.message : "Invalid JSON",
                  );
                }
              }}
            >
              Apply JSON to draft
            </button>
          </div>
        </div>
      </details>
    </fieldset>
  );
}

export function ContentPreview({ value }: { value: AdminRecord }) {
  return (
    <article className="studio-content-preview">
      <div className="studio-preview-label">
        <Eye size={15} />
        Unpublished learner preview
      </div>
      <div className="studio-actions">
        <Badge>{value.kind}</Badge>
        <Badge>{value.difficulty}</Badge>
        <Badge>{value.access === "PACK" ? "Pack access" : "Free"}</Badge>
        <span>{value.minutes} min</span>
      </div>
      <h2>{value.title || "Untitled content"}</h2>
      <p className="studio-preview-summary">{value.summary}</p>
      <Markdown>
        {value.kind === "INCIDENT"
          ? incidentNarrative({ ...value, body: value.body ?? "" })
          : value.body}
      </Markdown>
      {!!value.resources?.length && (
        <section>
          <h3>Related resources</h3>
          <ul>
            {value.resources.map((resource: AdminRecord, index: number) => (
              <li key={index}>
                {resource.title} — {resource.url}
              </li>
            ))}
          </ul>
        </section>
      )}
      {value.schema && (
        <>
          <h3>Synthetic schema</h3>
          <pre>{value.schema}</pre>
        </>
      )}
      {(value.examples ?? []).map((example: AdminRecord, i: number) => (
        <section key={i}>
          <h3>Example {i + 1}</h3>
          <div className="studio-form-grid">
            <pre>
              {typeof example.input === "string"
                ? example.input
                : JSON.stringify(example.input)}
            </pre>
            <pre>
              {typeof example.output === "string"
                ? example.output
                : JSON.stringify(example.output)}
            </pre>
          </div>
          <p>{example.explanation}</p>
        </section>
      ))}
      {value.starterCode && (
        <>
          <h3>Starter code</h3>
          <pre>{value.starterCode}</pre>
        </>
      )}
      {(value.evidence ?? []).map((item: AdminRecord, index: number) => (
        <section key={index}>
          <h3>{item.label}</h3>
          <pre>{item.text}</pre>
        </section>
      ))}
      {(value.checks ?? []).map((check: AdminRecord, index: number) => (
        <section key={index}>
          <h3>{check.question}</h3>
          <ol>
            {(check.options ?? []).map((option: string, i: number) => (
              <li key={i}>{option}</li>
            ))}
          </ol>
          <details>
            <summary>Administrator answer preview</summary>
            <p>
              Option {Number(check.answer) + 1}: {check.explanation}
            </p>
          </details>
        </section>
      ))}
      {value.followUp && (
        <>
          <h3>Follow-up</h3>
          <Markdown>{value.followUp}</Markdown>
        </>
      )}
      {(value.rubric ?? []).length > 0 && (
        <>
          <h3>Self-review rubric</h3>
          <ul>
            {value.rubric.map((item: string, index: number) => (
              <li key={index}>{item}</li>
            ))}
          </ul>
        </>
      )}
      <div className="studio-callout">
        Preview renders the draft locally. Saving and publishing are separate
        actions; protected hints, reference code, and solutions remain
        access-controlled by the backend.
      </div>
    </article>
  );
}
