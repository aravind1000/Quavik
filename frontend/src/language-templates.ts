import type { EditorLanguageId } from "./editor-languages";

// Starting points for editing; a template does not imply runtime support.
const starters: Partial<Record<EditorLanguageId, string>> = {
  java: 'public class Main {\n    public static void main(String[] args) {\n        System.out.println("Hello, world!");\n    }\n}\n',
  python: 'print("Hello, world!")\n',
  javascript: 'console.log("Hello, world!");\n',
  typescript:
    'const message: string = "Hello, world!";\nconsole.log(message);\n',
  sql: "SELECT 'Hello, world!' AS message;\n",
  c: '#include <stdio.h>\n\nint main(void) {\n    puts("Hello, world!");\n    return 0;\n}\n',
  cpp: '#include <iostream>\n\nint main() {\n    std::cout << "Hello, world!\\n";\n    return 0;\n}\n',
  csharp:
    'using System;\n\nclass Program {\n    static void Main() {\n        Console.WriteLine("Hello, world!");\n    }\n}\n',
  go: 'package main\n\nimport "fmt"\n\nfunc main() {\n    fmt.Println("Hello, world!")\n}\n',
  rust: 'fn main() {\n    println!("Hello, world!");\n}\n',
  kotlin: 'fun main() {\n    println("Hello, world!")\n}\n',
  swift: 'print("Hello, world!")\n',
  php: '<?php\n\necho "Hello, world!\\n";\n',
  ruby: 'puts "Hello, world!"\n',
  shell: "#!/usr/bin/env bash\nprintf 'Hello, world!\\n'\n",
  html: '<!doctype html>\n<html lang="en">\n<head>\n    <meta charset="utf-8">\n    <meta name="viewport" content="width=device-width, initial-scale=1">\n    <title>Hello, world!</title>\n</head>\n<body>\n    <h1>Hello, world!</h1>\n</body>\n</html>\n',
  css: "/* Styles for a simple greeting page. */\nbody {\n    margin: 0;\n    padding: 2rem;\n    font-family: system-ui, sans-serif;\n    color: #20232b;\n    background: #f7f8fb;\n}\n\nh1 {\n    color: #377cf2;\n}\n",
  json: '{\n  "message": "Hello, world!"\n}\n',
  markdown:
    "# Hello, world!\n\nA small place to write, explain, and explore an idea.\n",
};

export function getLanguageStarter(id: string): string {
  const language = id.toLowerCase() as EditorLanguageId;
  return Object.hasOwn(starters, language) ? (starters[language] ?? "") : "";
}
