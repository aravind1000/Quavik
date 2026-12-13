import { afterEach, describe, expect, it, vi } from "vitest";
import {
  transpileModule,
  ScriptTarget,
  ModuleKind,
  DiagnosticCategory,
} from "typescript";
import { curatedLanguageIds } from "./editor-languages";
import { getLanguageStarter } from "./language-templates";

afterEach(() => vi.restoreAllMocks());

describe("authored language starting points", () => {
  it("provides a nonempty, newline-terminated starter for every curated language", () => {
    expect(curatedLanguageIds).toHaveLength(19);
    for (const id of curatedLanguageIds) {
      const source = getLanguageStarter(id);
      expect(source.trim(), id).not.toBe("");
      expect(source.endsWith("\n"), id).toBe(true);
      expect(getLanguageStarter(id.toUpperCase())).toBe(source);
    }
  });

  it("leaves legacy and unknown languages empty instead of guessing a program or reading prototype properties", () => {
    for (const id of [
      "abap",
      "freemarker2",
      "unknown",
      "__proto__",
      "constructor",
      "toString",
      "",
    ]) {
      expect(getLanguageStarter(id), id).toBe("");
    }
  });

  it("starts Java with a complete Main entry point rather than a problem-specific Solution contract", () => {
    const source = getLanguageStarter("java");
    expect(source).toContain("public class Main {");
    expect(source).toContain("public static void main(String[] args)");
    expect(source).toContain('System.out.println("Hello, world!");');
    expect(source).not.toContain("class Solution");
  });

  it("executes the original JavaScript starter and type-transpiles the TypeScript starter successfully", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    // Only the fixed authored starter runs here; learner code is never evaluated by the app.
    new Function(getLanguageStarter("javascript"))();
    const result = transpileModule(getLanguageStarter("typescript"), {
      reportDiagnostics: true,
      compilerOptions: {
        target: ScriptTarget.ES2022,
        module: ModuleKind.ESNext,
      },
    });
    expect(
      result.diagnostics?.filter(
        (item) => item.category === DiagnosticCategory.Error,
      ),
    ).toEqual([]);
    new Function(result.outputText)();
    expect(log).toHaveBeenNthCalledWith(1, "Hello, world!");
    expect(log).toHaveBeenNthCalledWith(2, "Hello, world!");
  });

  it("contains a read-only SQL greeting and valid JSON data without execution claims for markup", () => {
    expect(getLanguageStarter("sql")).toBe(
      "SELECT 'Hello, world!' AS message;\n",
    );
    expect(JSON.parse(getLanguageStarter("json"))).toEqual({
      message: "Hello, world!",
    });
    expect(getLanguageStarter("html")).toContain('<html lang="en">');
    expect(getLanguageStarter("html")).toContain("<h1>Hello, world!</h1>");
    expect(getLanguageStarter("css")).toContain(
      "font-family: system-ui, sans-serif;",
    );
    expect(getLanguageStarter("markdown")).toMatch(/^# Hello, world!/);
    expect(getLanguageStarter("shell")).toMatch(/^#!\/usr\/bin\/env bash\n/);
  });
});
