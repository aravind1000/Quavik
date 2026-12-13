import "./brand-mark.css";

/** Quavik's folded Q/V monogram. The surrounding wordmark names the brand. */
export function BrandMark({ className = "" }: { className?: string }) {
  return (
    <svg
      className={`quavik-symbol ${className}`.trim()}
      viewBox="0 0 32 32"
      width="32"
      height="32"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        fill="currentColor"
        d="M8 3h15l7 7v8l-7 7-5-5 5-5v-2l-3-3h-9l-3 3v7l3 3h4l7 7H8l-7-7V10l7-7Z"
      />
      <path
        className="quavik-symbol-accent"
        d="m16 16 7 7 7-7v9l-7 7-7-7v-9Z"
      />
    </svg>
  );
}
