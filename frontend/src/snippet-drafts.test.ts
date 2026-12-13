import { describe, expect, it } from "vitest";
import { curatedLanguageIds } from "./editor-languages";
import { getLanguageStarter } from "./language-templates";
import {
  createSnippetEditor,
  newJavaProgram,
  normalizeSnippetEditor,
  otherUnsavedSnippetLanguages,
  recordSavedSnippet,
  snippetHasChanges,
  snippetPayload,
  switchSnippetLanguage,
} from "./snippet-drafts";

describe("independent language drafts", () => {
  it("offers a Main template for a new Java slot, preserving intentionally blank saved source", () => {
    const savedBlank = createSnippetEditor({
      id: "saved-empty",
      title: "Blank Java",
      description: "",
      language: "JAVA",
      code: "",
    });
    expect(savedBlank.code).toBe("");
    const python = createSnippetEditor({
      title: "A new program",
      description: "",
      language: "PYTHON",
      code: "",
    });
    expect(switchSnippetLanguage(python, "java").code).toBe(newJavaProgram);
  });
  it("restores each language's source, metadata and saved identity without overwriting another language", () => {
    let java = createSnippetEditor({
      id: "saved-java",
      title: "Java invariant",
      description: "Java notes",
      language: "JAVA",
      code: "class Original {}",
    });
    java = {
      ...java,
      code: "class MyJavaDraft {}",
      title: "Unsubmitted Java title",
    };
    let python = switchSnippetLanguage(java, "python");
    expect(python.id).toBeUndefined();
    expect(python.code).toBe(getLanguageStarter("python"));
    python = {
      ...python,
      title: "Python invariant",
      code: "print('Python draft')",
    };
    expect(snippetPayload(python)).toMatchObject({
      language: "PYTHON",
      code: "print('Python draft')",
    });
    expect(snippetPayload(python)).not.toHaveProperty("id");
    const restoredJava = switchSnippetLanguage(python, "java");
    expect(restoredJava).toMatchObject({
      id: "saved-java",
      code: "class MyJavaDraft {}",
      title: "Unsubmitted Java title",
      description: "Java notes",
    });
    expect(switchSnippetLanguage(restoredJava, "python")).toMatchObject({
      id: undefined,
      title: "Python invariant",
      code: "print('Python draft')",
    });
  });
  it("initializes every curated new language slot from the shared starter without carrying another language's source", () => {
    const original = createSnippetEditor({
      id: "legacy-plaintext",
      title: "Original private source",
      description: "Preserve my original notes",
      language: "PLAINTEXT",
      code: "Original learner text",
      contentId: "dsa-window-sum",
      tags: ["private"],
    });
    expect(curatedLanguageIds).toHaveLength(19);
    for (const language of curatedLanguageIds) {
      const next = switchSnippetLanguage(original, language);
      expect(next.code).toBe(getLanguageStarter(language));
      expect(next.code.trim()).not.toBe("");
      expect(next.code).not.toBe(original.code);
      expect(next.language).toBe(language.toUpperCase());
      expect(next.id).toBeUndefined();
      expect(next.contentId).toBe(original.contentId);
      expect(next.tags).toEqual(original.tags);
      expect(switchSnippetLanguage(next, "plaintext")).toMatchObject({
        id: original.id,
        code: original.code,
        description: original.description,
      });
    }
  });
  it("reselects an edited current language without replacing its source, saved identity or dirty baseline", () => {
    const saved = createSnippetEditor({
      id: "java-saved",
      title: "Saved Java",
      description: "",
      language: "JAVA",
      code: "class Saved {}",
    });
    const java = { ...saved, code: "class EditedJava {}" };
    expect(switchSnippetLanguage(java, "java")).toBe(java);
    const python = {
      ...switchSnippetLanguage(java, "python"),
      code: "print('edited Python')",
    };
    expect(switchSnippetLanguage(python, "python")).toBe(python);
    expect(snippetHasChanges(python)).toBe(true);
    const restored = switchSnippetLanguage(python, "java");
    expect(restored.id).toBe("java-saved");
    expect(restored.code).toBe("class EditedJava {}");
    expect(restored.baseline).toBe(saved.baseline);
    expect(switchSnippetLanguage(restored, "python").code).toBe(
      "print('edited Python')",
    );
  });
  it("keeps other unsaved buffers visible after a save and clears only the saved language's dirty baseline", () => {
    const original = createSnippetEditor({
      id: "java-one",
      title: "An invariant",
      description: "",
      language: "JAVA",
      code: "class Saved {}",
    });
    let python = switchSnippetLanguage(
      { ...original, code: "class Unsaved {}" },
      "python",
    );
    python = { ...python, code: "print('saved')" };
    const saved = recordSavedSnippet(python, {
      ...snippetPayload(python),
      id: "python-two",
    });
    expect(otherUnsavedSnippetLanguages(saved)).toEqual(["JAVA"]);
    expect(snippetHasChanges(saved)).toBe(true);
    const java = switchSnippetLanguage(saved, "java");
    expect(java.id).toBe("java-one");
    expect(java.code).toBe("class Unsaved {}");
    const savedJava = recordSavedSnippet(java, {
      ...snippetPayload(java),
      id: "java-one",
    });
    expect(otherUnsavedSnippetLanguages(savedJava)).toEqual([]);
    expect(snippetHasChanges(savedJava)).toBe(false);
    expect(switchSnippetLanguage(savedJava, "python")).toMatchObject({
      id: "python-two",
      code: "print('saved')",
    });
  });
  it("migrates an existing Java browser draft while preserving its unsaved source and baseline", () => {
    const initial = {
      id: "legacy",
      title: "Existing draft",
      description: "",
      language: "JAVA" as const,
      code: "class Original {}",
    };
    const migrated = normalizeSnippetEditor({
      ...initial,
      code: "class MyUnsavedWork {}",
      baseline: JSON.stringify(initial),
    });
    expect(migrated.code).toBe("class MyUnsavedWork {}");
    expect(migrated.id).toBe("legacy");
    expect(snippetHasChanges(migrated)).toBe(true);
    expect(
      switchSnippetLanguage(switchSnippetLanguage(migrated, "rust"), "java")
        .code,
    ).toBe("class MyUnsavedWork {}");
  });
});
