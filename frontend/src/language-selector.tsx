import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search } from "lucide-react";
import {
  getSelectableLanguages,
  type EditorLanguageId,
} from "./editor-languages";
import "./language-selector.css";

export function LanguageSelector({
  value,
  onChange,
  label = "Language",
  disabled = false,
}: {
  value: EditorLanguageId;
  onChange: (language: EditorLanguageId) => void;
  label?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [active, setActive] = useState(0);
  const [position, setPosition] = useState({ left: 16, top: 60, width: 320 });
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const choices = getSelectableLanguages(value);
  const current = choices.find((item) => item.id === value)!;
  const filtered = choices.filter((item) =>
    [item.label, item.id, ...item.aliases, ...item.extensions]
      .join(" ")
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  const close = (restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) trigger.current?.focus();
  };
  const choose = (language: EditorLanguageId) => {
    onChange(language);
    close(true);
  };
  useEffect(() => {
    if (!open) return;
    const place = () => {
      const rect = trigger.current?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.min(340, window.innerWidth - 32);
      const height = Math.min(350, window.innerHeight - 32);
      setPosition({
        left: Math.max(16, Math.min(rect.left, window.innerWidth - width - 16)),
        top:
          rect.bottom + height + 8 > window.innerHeight
            ? Math.max(16, rect.top - height - 6)
            : rect.bottom + 6,
        width,
      });
    };
    place();
    input.current?.focus();
    const outside = (event: PointerEvent) => {
      if (
        !panel.current?.contains(event.target as Node) &&
        !trigger.current?.contains(event.target as Node)
      )
        setOpen(false);
    };
    const relocate = () => place();
    document.addEventListener("pointerdown", outside);
    window.addEventListener("resize", relocate);
    window.addEventListener("scroll", relocate, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", relocate);
      window.removeEventListener("scroll", relocate, true);
    };
  }, [open]);
  useEffect(() => {
    if (open)
      panel.current
        ?.querySelector<HTMLElement>(`[data-option-index="${active}"]`)
        ?.scrollIntoView?.({ block: "nearest" });
  }, [active, open]);
  const keyboard = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close(true);
    } else if (event.key === "Tab") close(true);
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setActive(
        (index) =>
          (index + (event.key === "ArrowDown" ? 1 : -1) + filtered.length) %
          Math.max(filtered.length, 1),
      );
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      setActive(event.key === "Home" ? 0 : Math.max(0, filtered.length - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (filtered[active]) choose(filtered[active].id);
    }
  };
  return (
    <div className="language-selector">
      <button
        ref={trigger}
        type="button"
        role="combobox"
        aria-label={label + ": " + current.label}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={id + "-options"}
        disabled={disabled}
        className="language-selector-trigger"
        onClick={() => {
          setSearch("");
          setActive(choices.findIndex((item) => item.id === value));
          setOpen(!open);
        }}
      >
        <span>{current.label}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open &&
        createPortal(
          <div ref={panel} className="language-selector-panel" style={position}>
            <label className="language-selector-search">
              <Search size={15} aria-hidden="true" />
              <input
                ref={input}
                type="search"
                aria-label={"Search " + label.toLowerCase() + "s"}
                placeholder={"Search " + choices.length + " editor languages"}
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setActive(0);
                }}
                onKeyDown={keyboard}
                aria-controls={id + "-options"}
                aria-activedescendant={
                  filtered[active]
                    ? id + "-option-" + filtered[active].id
                    : undefined
                }
              />
            </label>
            <div
              role="listbox"
              aria-label={label + " options"}
              id={id + "-options"}
              className="language-selector-options"
            >
              {filtered.map((item, index) => (
                <button
                  type="button"
                  role="option"
                  id={id + "-option-" + item.id}
                  aria-selected={value === item.id}
                  key={item.id}
                  tabIndex={-1}
                  data-option-index={index}
                  className={active === index ? "is-highlighted" : ""}
                  onPointerMove={() => setActive(index)}
                  onClick={() => choose(item.id)}
                >
                  <span>
                    {item.label}
                    <small>{item.id}</small>
                  </span>
                  {value === item.id && <Check size={15} />}
                </button>
              ))}
              {!filtered.length && (
                <p role="status">No matching editor language.</p>
              )}
            </div>
            <div className="language-selector-caption">
              Syntax editing · execution depends on the selected environment.
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
