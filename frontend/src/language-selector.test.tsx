import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LanguageSelector } from "./language-selector";
afterEach(cleanup);
describe("searchable editor language selection", () => {
  it("searches aliases and chooses a language by keyboard without submitting the surrounding form", () => {
    const change = vi.fn();
    const submit = vi.fn((event) => event.preventDefault());
    render(
      <form onSubmit={submit}>
        <LanguageSelector value="java" onChange={change} />
        <button type="submit">Save</button>
      </form>,
    );
    fireEvent.click(screen.getByRole("combobox", { name: "Language: Java" }));
    const search = screen.getByRole("searchbox", { name: "Search languages" });
    expect(search).toHaveFocus();
    fireEvent.change(search, { target: { value: "C++" } });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    fireEvent.keyDown(search, { key: "Enter" });
    expect(change).toHaveBeenCalledExactlyOnceWith("cpp");
    expect(submit).not.toHaveBeenCalled();
    expect(
      screen.getByRole("combobox", { name: "Language: Java" }),
    ).toHaveFocus();
  });
  it("shows the 19 common options, reports an empty search and closes on Escape with focus restored", () => {
    render(<LanguageSelector value="python" onChange={vi.fn()} />);
    const trigger = screen.getByRole("combobox", { name: "Language: Python" });
    fireEvent.click(trigger);
    expect(screen.getAllByRole("option")).toHaveLength(19);
    const search = screen.getByRole("searchbox", { name: "Search languages" });
    fireEvent.change(search, { target: { value: "not-a-shipped-language" } });
    expect(screen.getByRole("status")).toHaveTextContent(
      "No matching editor language.",
    );
    fireEvent.keyDown(search, { key: "Escape" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveFocus();
  });
  it("retains a saved legacy selection and lets its owner choose a common language by keyboard", () => {
    const change = vi.fn();
    render(<LanguageSelector value="abap" onChange={change} />);
    const trigger = screen.getByRole("combobox", { name: "Language: abap" });
    fireEvent.click(trigger);
    expect(screen.getAllByRole("option")).toHaveLength(20);
    expect(screen.getByRole("option", { selected: true })).toHaveTextContent(
      "abap",
    );
    const search = screen.getByRole("searchbox", { name: "Search languages" });
    fireEvent.change(search, { target: { value: "python" } });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(change).toHaveBeenCalledExactlyOnceWith("python");
    expect(trigger).toHaveFocus();
  });
  it("finds Bash by its common name without replacing the stable shell language ID", () => {
    const change = vi.fn();
    render(<LanguageSelector value="shell" onChange={change} />);
    fireEvent.click(screen.getByRole("combobox", { name: "Language: Bash" }));
    const search = screen.getByRole("searchbox", { name: "Search languages" });
    fireEvent.change(search, { target: { value: "bash" } });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    fireEvent.keyDown(search, { key: "Enter" });
    expect(change).toHaveBeenCalledExactlyOnceWith("shell");
  });
});
