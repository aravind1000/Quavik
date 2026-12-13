export const languageIds = [
  "abap",
  "aes",
  "apex",
  "azcli",
  "bat",
  "bicep",
  "c",
  "cameligo",
  "clojure",
  "coffeescript",
  "cpp",
  "csharp",
  "csp",
  "css",
  "cypher",
  "dart",
  "dockerfile",
  "ecl",
  "elixir",
  "flow9",
  "freemarker2",
  "freemarker2.tag-angle.interpolation-bracket",
  "freemarker2.tag-angle.interpolation-dollar",
  "freemarker2.tag-auto.interpolation-bracket",
  "freemarker2.tag-auto.interpolation-dollar",
  "freemarker2.tag-bracket.interpolation-bracket",
  "freemarker2.tag-bracket.interpolation-dollar",
  "fsharp",
  "go",
  "graphql",
  "handlebars",
  "hcl",
  "html",
  "ini",
  "java",
  "javascript",
  "json",
  "julia",
  "kotlin",
  "less",
  "lexon",
  "liquid",
  "lua",
  "m3",
  "markdown",
  "mdx",
  "mips",
  "msdax",
  "mysql",
  "objective-c",
  "pascal",
  "pascaligo",
  "perl",
  "pgsql",
  "php",
  "pla",
  "plaintext",
  "postiats",
  "powerquery",
  "powershell",
  "proto",
  "pug",
  "python",
  "qsharp",
  "r",
  "razor",
  "redis",
  "redshift",
  "restructuredtext",
  "ruby",
  "rust",
  "sb",
  "scala",
  "scheme",
  "scss",
  "shell",
  "sol",
  "sparql",
  "sql",
  "st",
  "swift",
  "systemverilog",
  "tcl",
  "twig",
  "typescript",
  "typespec",
  "vb",
  "verilog",
  "wgsl",
  "xml",
  "yaml",
] as const;
export type EditorLanguageId = (typeof languageIds)[number];
export type StoredLanguageId = Uppercase<EditorLanguageId>;
export const storedLanguageIds = languageIds.map(
  (id) => id.toUpperCase() as StoredLanguageId,
);

export interface EditorLanguage {
  id: EditorLanguageId;
  storageId: StoredLanguageId;
  label: string;
  aliases: string[];
  extensions: string[];
  filename: string;
}

// Metadata comes from the pinned official registrations; executable grammars remain lazy.
const registrationSources = import.meta.glob<string>(
  "/node_modules/monaco-editor/esm/vs/languages/definitions/*/register.js",
  { query: "?raw", import: "default", eager: true, exhaustive: true },
);
const registrationLoaders = import.meta.glob(
  "/node_modules/monaco-editor/esm/vs/languages/definitions/*/register.js",
  { exhaustive: true },
);
const jsonSources = import.meta.glob<string>(
  "/node_modules/monaco-editor/esm/vs/languages/features/json/register.js",
  { query: "?raw", import: "default", eager: true, exhaustive: true },
);
const jsonLoaders = import.meta.glob(
  "/node_modules/monaco-editor/esm/vs/languages/features/json/register.js",
  { exhaustive: true },
);
const known = new Set<string>(languageIds);
const moduleForLanguage = new Map<string, string>();
function stringArray(block: string, key: string): string[] {
  const value = block.match(
    new RegExp("\\b" + key + ":\\s*(\\[[\\s\\S]*?\\])"),
  )?.[1];
  return value ? (JSON.parse(value) as string[]) : [];
}
const found = new Map<EditorLanguageId, EditorLanguage>();
for (const [path, source] of Object.entries({
  ...registrationSources,
  ...jsonSources,
})) {
  for (const match of source.matchAll(
    /(?:registerLanguage|languages\.register)\(\{([\s\S]*?)\n\}\);/g,
  )) {
    const block = match[1];
    const id = block.match(/\bid:\s*"([^"]+)"/)?.[1];
    if (!id || !known.has(id))
      throw new Error("The pinned editor language registry needs review.");
    const aliases = stringArray(block, "aliases");
    const extensions = stringArray(block, "extensions");
    const filenames = stringArray(block, "filenames");
    const languageId = id as EditorLanguageId;
    found.set(languageId, {
      id: languageId,
      storageId: id.toUpperCase() as StoredLanguageId,
      label: aliases[0] ?? id,
      aliases,
      extensions,
      filename:
        filenames[0] ??
        (id === "dockerfile"
          ? "Dockerfile"
          : "workspace" +
            (extensions[0] ??
              found.get(id.split(".")[0] as EditorLanguageId)?.extensions[0] ??
              ".txt")),
    });
    moduleForLanguage.set(id, path);
  }
}
found.set("plaintext", {
  id: "plaintext",
  storageId: "PLAINTEXT",
  label: "Plain Text",
  aliases: ["text", "txt"],
  extensions: [".txt"],
  filename: "workspace.txt",
});
if (found.size !== languageIds.length)
  throw new Error("The pinned editor language registry is incomplete.");
export const allEditorLanguages: readonly EditorLanguage[] = [
  ...found.values(),
].sort((a, b) => a.label.localeCompare(b.label));
export const curatedLanguageIds = [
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
] as const satisfies readonly EditorLanguageId[];
export const languages: readonly EditorLanguage[] = curatedLanguageIds.map(
  (id) => {
    const metadata = found.get(id)!;
    return id === "shell"
      ? { ...metadata, label: "Bash", aliases: [...metadata.aliases, "Bash"] }
      : metadata;
  },
);
export const editorLanguages = languages;
export function getSelectableLanguages(
  current?: EditorLanguageId,
): readonly EditorLanguage[] {
  const legacy = current && found.get(current);
  return legacy && !languages.some((item) => item.id === legacy.id)
    ? [legacy, ...languages]
    : languages;
}
export function getEditorLanguage(value: string): EditorLanguage | undefined {
  return found.get(value.toLowerCase() as EditorLanguageId);
}
export function languageLabel(value: string): string {
  return getEditorLanguage(value)?.label ?? value;
}
const loaded = new Map<string, Promise<unknown>>();
export function ensureEditorLanguage(
  value: EditorLanguageId,
): Promise<unknown> {
  if (value === "plaintext") return Promise.resolve();
  const path = moduleForLanguage.get(value);
  if (!path) return Promise.reject(new Error("Unsupported editor language."));
  if (!loaded.has(path)) {
    const load = registrationLoaders[path] ?? jsonLoaders[path];
    loaded.set(
      path,
      load().catch((error: unknown) => {
        loaded.delete(path);
        throw error;
      }),
    );
  }
  return loaded.get(path)!.then(async () => {
    const core =
      await import("../node_modules/monaco-editor/esm/vs/editor/editor.api.js");
    if (
      !core.languages.getLanguages().some((language) => language.id === value)
    )
      throw new Error("The local editor language did not register.");
  });
}
