import { expect, type Locator } from "@playwright/test";

/** Operates the real editor through keyboard selection, UI paste and source export. */
export class EditorInput {
  readonly root: Locator;
  constructor(
    scope: Locator,
    readonly label = "Source code",
  ) {
    this.root = scope.locator(".code-editor").filter({ visible: true });
  }
  get surface() {
    return this.root.locator(
      ".monaco-editor:visible,textarea.code-textarea:visible",
    );
  }
  private fallback() {
    return this.root.locator("textarea.code-textarea:visible");
  }
  async fill(value: string) {
    const fallback = this.fallback();
    if (await fallback.count()) {
      await fallback.fill(value);
      return;
    }
    const target = this.root.getByRole("textbox", {
      name: this.label,
      exact: true,
    });
    await expect(target).toHaveCount(1);
    await target.focus();
    await this.root.page().keyboard.press("ControlOrMeta+A");
    // Monaco's regular paste handler preserves a whole file; typing newlines
    // would invoke auto-indent and auto-closing. No system clipboard is read.
    await target.evaluate((element, text) => {
      const data = new DataTransfer();
      data.setData("text/plain", text);
      element.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData: data,
          bubbles: true,
          cancelable: true,
          composed: true,
        }),
      );
    }, value);
  }
  async inputValue() {
    const fallback = this.fallback();
    if (await fallback.count()) return fallback.inputValue();
    // Download source is an actual user action; it returns the complete document,
    // including offscreen lines, without a hidden Monaco model or clipboard access.
    const pending = this.root
      .page()
      .waitForEvent("download", { timeout: 15000 });
    await this.root
      .getByRole("button", { name: "Download source", exact: true })
      .click();
    const stream = await (await pending).createReadStream();
    if (!stream) throw new Error("The editor source download was unavailable.");
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of stream) {
      const value = Buffer.from(chunk);
      bytes += value.length;
      if (bytes > 1024 * 1024)
        throw new Error("The editor source download exceeded the test bound.");
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString("utf8");
  }
  async isEditable() {
    const fallback = this.fallback();
    if (await fallback.count()) return fallback.isEditable();
    if (
      await this.root.evaluate((element) =>
        element.classList.contains("readonly-editor"),
      )
    )
      return false;
    return this.root
      .getByRole("textbox", { name: this.label, exact: true })
      .evaluate(
        (element) =>
          !(element instanceof HTMLTextAreaElement && element.readOnly) &&
          element.getAttribute("aria-readonly") !== "true",
      );
  }
}

export async function editorInput(scope: Locator, label = "Source code") {
  const input = new EditorInput(scope, label);
  await expect(input.root, `One editor is scoped for ${label}`).toHaveCount(1);
  await expect(input.surface).toBeVisible();
  return input;
}

export async function expectCode(input: EditorInput, value: string) {
  await expect
    .poll(() => input.inputValue(), {
      message: `The ${input.label} UI exports the expected source`,
    })
    .toBe(value);
}
