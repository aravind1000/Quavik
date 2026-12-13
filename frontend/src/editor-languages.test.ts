import { describe, expect, it } from "vitest";
import {
  getEditorLanguage,
  getSelectableLanguages,
  languageIds,
  languages,
  allEditorLanguages,
  curatedLanguageIds,
  editorLanguages,
  storedLanguageIds,
} from "./editor-languages";

const rawSources = import.meta.glob<string>(
  "/node_modules/monaco-editor/esm/vs/languages/definitions/*/register.js",
  { query: "?raw", import: "default", eager: true, exhaustive: true },
);
describe("pinned official editor registry", () => {
  it("includes every shipped basic registration plus JSON and plain text with exact stable IDs", () => {
    const registered = Object.values(rawSources).flatMap((source) =>
      [...source.matchAll(/\bid:\s*"([^"]+)"/g)].map((match) => match[1]),
    );
    expect([...languageIds].sort()).toEqual(
      [...registered, "json", "plaintext"].sort(),
    );
    expect(allEditorLanguages).toHaveLength(91);
    expect(languageIds.every((id) => getEditorLanguage(id)?.id === id)).toBe(
      true,
    );
    expect(new Set(storedLanguageIds).size).toBe(91);
    expect(storedLanguageIds.every((id) => id.length <= 64)).toBe(true);
    expect(getEditorLanguage("JAVA")?.id).toBe("java");
    expect(getEditorLanguage("SQL")?.id).toBe("sql");
    expect(
      getEditorLanguage("FREEMARKER2.TAG-BRACKET.INTERPOLATION-BRACKET")?.label,
    ).toBe("FreeMarker2 (Bracket/Bracket)");
  });

  it("offers exactly the 19 common languages while retaining the complete installed registry", () => {
    expect(curatedLanguageIds).toEqual([
      "java",
      "python",
      "javascript",
      "typescript",
      "sql",
      "c",
      "cpp",
      "csharp",
      "go",
      "rust",
      "kotlin",
      "swift",
      "php",
      "ruby",
      "shell",
      "html",
      "css",
      "json",
      "markdown",
    ]);
    expect(languages.map((item) => item.id)).toEqual(curatedLanguageIds);
    expect(languages).toHaveLength(19);
    expect(editorLanguages).toBe(languages);
    expect(languages.find((item) => item.id === "shell")).toMatchObject({
      label: "Bash",
      aliases: expect.arrayContaining(["Shell", "Bash"]),
    });
  });

  it("adds only the current legacy language to the picker without changing its stored identity", () => {
    const choices = getSelectableLanguages(
      "freemarker2.tag-bracket.interpolation-bracket",
    );
    expect(choices).toHaveLength(20);
    expect(choices[0]).toMatchObject({
      id: "freemarker2.tag-bracket.interpolation-bracket",
      storageId: "FREEMARKER2.TAG-BRACKET.INTERPOLATION-BRACKET",
    });
    expect(choices.slice(1)).toEqual(languages);
    expect(getSelectableLanguages("java")).toBe(languages);
    expect(getSelectableLanguages()).toBe(languages);
  });
  it("retains official names and extensions rather than presenting unsupported execution as a language feature", () => {
    expect(getEditorLanguage("python")).toMatchObject({
      storageId: "PYTHON",
      label: "Python",
      extensions: expect.arrayContaining([".py"]),
    });
    expect(getEditorLanguage("cpp")?.label).toBe("C++");
    expect(getEditorLanguage("csharp")?.label).toBe("C#");
    expect(getEditorLanguage("invented-language")).toBeUndefined();
  });
});
