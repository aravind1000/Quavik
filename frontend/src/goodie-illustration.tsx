import { BrandMark } from "./brand-mark";

/** Original flat product illustrations, never photographs of stocked goods. */
export function GoodieIllustration({ kind }: { kind: string }) {
  const paper = "var(--surface, #fffdf8)",
    shade = "var(--surface2, #eee8dc)",
    accent = "var(--accent, #f2542d)";
  const type = kind.toUpperCase();
  return (
    <svg
      className="goodie-art"
      viewBox="0 0 320 190"
      fill="none"
      aria-hidden="true"
      focusable="false"
      style={{
        display: "block",
        width: "100%",
        height: "100%",
        color: "var(--text)",
      }}
    >
      <path
        d="M41 164h238"
        stroke="currentColor"
        strokeOpacity=".12"
        strokeWidth="1.5"
      />
      {type === "MUG" ? (
        <>
          <path
            d="M199 61h17a26 26 0 0 1 0 52h-17"
            stroke="currentColor"
            strokeWidth="9"
          />
          <path
            d="M102 48h102v89a18 18 0 0 1-18 18h-66a18 18 0 0 1-18-18V48Z"
            fill={shade}
            stroke="currentColor"
            strokeWidth="2"
          />
          <ellipse
            cx="153"
            cy="48"
            rx="51"
            ry="10"
            fill={paper}
            stroke="currentColor"
            strokeWidth="2"
          />
          <path
            d="M114 66v65c0 8 5 12 10 12"
            stroke="currentColor"
            strokeOpacity=".18"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <g transform="translate(137 82)">
            <BrandMark />
          </g>
        </>
      ) : type === "BOTTLE" ? (
        <>
          <path
            d="M139 35h43v14c0 12 10 16 10 29v70a12 12 0 0 1-12 12h-39a12 12 0 0 1-12-12V78c0-13 10-17 10-29V35Z"
            fill={shade}
            stroke="currentColor"
            strokeWidth="2"
          />
          <rect
            x="138"
            y="22"
            width="45"
            height="17"
            rx="5"
            fill="currentColor"
          />
          <path
            d="M140 28h41M138 151h43"
            stroke={paper}
            strokeOpacity=".5"
            strokeWidth="1.5"
          />
          <path
            d="M129 80h63v47h-63"
            fill={paper}
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <g transform="translate(146 88) scale(.9)">
            <BrandMark />
          </g>
          <path
            d="M140 54c-2 10-5 14-5 24"
            stroke="currentColor"
            strokeOpacity=".2"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </>
      ) : type === "HOODIE" || type === "TSHIRT" ? (
        <>
          <path
            d="m123 48-27 14-31 42 26 18 22-26v65h96V96l22 26 26-18-31-42-27-14Z"
            fill={shade}
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          {type === "HOODIE" ? (
            <>
              <path
                d="M126 50c-1-30 11-39 35-39s36 9 35 39l-35 20-35-20Z"
                fill={paper}
                stroke="currentColor"
                strokeWidth="2"
              />
              <path
                d="m134 48 27-17 27 17M151 67v22m20-22v22"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
              <path
                d="m132 132 8-14h43l8 14v13h-59v-13Z"
                stroke="currentColor"
                strokeWidth="1.5"
              />
              <path d="M161 72v89" stroke="currentColor" strokeOpacity=".35" />
            </>
          ) : (
            <path
              d="M136 48a25 25 0 0 0 50 0"
              stroke="currentColor"
              strokeWidth="2"
            />
          )}
          <g
            transform={
              type === "HOODIE"
                ? "translate(176 78) scale(.55)"
                : "translate(145 80) scale(1)"
            }
          >
            <BrandMark />
          </g>
          <path
            d="M114 154h95M80 109l18 12m126 0 19-12"
            stroke="currentColor"
            strokeOpacity=".3"
            strokeWidth="1.5"
          />
        </>
      ) : type === "CAP" ? (
        <>
          <path
            d="M97 119c0-56 25-86 68-86s63 36 63 86H97Z"
            fill={shade}
            stroke="currentColor"
            strokeWidth="2"
          />
          <path
            d="M98 117c42-12 94-5 130 2 18 4 36 13 37 22-35 20-89 10-121-4l-46-20Z"
            fill={paper}
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <path
            d="M164 34c-19 20-24 49-23 79m23-79c18 21 22 49 20 80"
            stroke="currentColor"
            strokeOpacity=".25"
            strokeWidth="1.5"
          />
          <rect
            x="156"
            y="28"
            width="16"
            height="8"
            rx="4"
            fill="currentColor"
          />
          <g transform="translate(148 67) scale(.9)">
            <BrandMark />
          </g>
        </>
      ) : type === "ACCESS" || type === "COUPON" ? (
        <>
          <g transform="rotate(-8 160 95)">
            <rect
              x="65"
              y="44"
              width="198"
              height="112"
              rx="8"
              fill="currentColor"
              fillOpacity=".12"
            />
            <path
              d="M68 37h184a7 7 0 0 1 7 7v31a16 16 0 0 0 0 32v31a7 7 0 0 1-7 7H68a7 7 0 0 1-7-7v-31a16 16 0 0 0 0-32V44a7 7 0 0 1 7-7Z"
              fill={paper}
              stroke="currentColor"
              strokeWidth="2"
            />
            <path
              d="M208 45v91"
              stroke="currentColor"
              strokeOpacity=".3"
              strokeWidth="1.5"
              strokeDasharray="4 5"
            />
            <g transform="translate(83 58) scale(.7)">
              <BrandMark />
            </g>
            <text
              x="83"
              y="114"
              fill="currentColor"
              fontSize="18"
              fontFamily="var(--display-font)"
              fontWeight="700"
            >
              {type === "ACCESS" ? "Quavik access" : "A little extra."}
            </text>
            <path
              d="M219 67h20m-20 8h13m-13 44h20"
              stroke="currentColor"
              strokeWidth="2"
            />
            <path d="m83 125 53-1" stroke={accent} strokeWidth="4" />
          </g>
        </>
      ) : type === "EXPERIENCE" ? (
        <>
          <rect
            x="53"
            y="28"
            width="216"
            height="131"
            rx="8"
            fill="currentColor"
            fillOpacity=".12"
          />
          <rect
            x="48"
            y="23"
            width="216"
            height="131"
            rx="8"
            fill={paper}
            stroke="currentColor"
            strokeWidth="2"
          />
          <path
            d="M48 46h216M156 46v88"
            stroke="currentColor"
            strokeOpacity=".25"
            strokeWidth="1.5"
          />
          <circle
            cx="100"
            cy="80"
            r="15"
            fill={shade}
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <path
            d="M76 125c0-23 48-23 48 0"
            fill={shade}
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <circle
            cx="207"
            cy="80"
            r="15"
            fill={shade}
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <path
            d="M183 125c0-23 48-23 48 0"
            fill={shade}
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <g transform="translate(58 29) scale(.37)">
            <BrandMark />
          </g>
          <path
            d="M139 143h33"
            stroke={accent}
            strokeWidth="4"
            strokeLinecap="round"
          />
        </>
      ) : (
        <>
          <g
            transform={
              type === "CANVAS" ? "translate(0 0)" : "rotate(-7 160 95)"
            }
          >
            <rect
              x="83"
              y="30"
              width="172"
              height="132"
              rx="5"
              fill="currentColor"
              fillOpacity=".12"
            />
            <rect
              x="78"
              y="25"
              width="172"
              height="132"
              rx="5"
              fill={shade}
              stroke="currentColor"
              strokeWidth="1.5"
            />
            <rect
              x="66"
              y="35"
              width="172"
              height="132"
              rx="5"
              fill={paper}
              stroke="currentColor"
              strokeWidth="2"
            />
            <path
              d="M66 67h172"
              stroke="currentColor"
              strokeOpacity=".25"
              strokeWidth="1.5"
            />
            <g transform="translate(78 43) scale(.5)">
              <BrandMark />
            </g>
            <text
              x="104"
              y="56"
              fill="currentColor"
              fontSize="12"
              fontWeight="650"
              fontFamily="var(--font-sans)"
            >
              {type === "SQL"
                ? "QUERY REVIEW"
                : type === "CANVAS"
                  ? "INCIDENT CANVAS"
                  : "PATTERN CARDS"}
            </text>
            {type === "SQL" ? (
              <>
                <rect
                  x="83"
                  y="82"
                  width="137"
                  height="58"
                  rx="2"
                  stroke="currentColor"
                  strokeWidth="1.5"
                />
                <path
                  d="M83 101h137M83 120h137M128 82v58m46-58v58"
                  stroke="currentColor"
                  strokeOpacity=".35"
                  strokeWidth="1.5"
                />
                <path
                  d="M92 92h23m23 0h21m25 0h25M92 111h18m28 0h18m28 0h16"
                  stroke="currentColor"
                  strokeWidth="2"
                />
                <path d="M91 130h20m27 0h18" stroke={accent} strokeWidth="3" />
              </>
            ) : type === "CANVAS" ? (
              <>
                <rect
                  x="81"
                  y="80"
                  width="61"
                  height="31"
                  rx="3"
                  stroke="currentColor"
                  strokeWidth="1.5"
                />
                <rect
                  x="158"
                  y="80"
                  width="63"
                  height="31"
                  rx="3"
                  stroke="currentColor"
                  strokeWidth="1.5"
                />
                <path
                  d="M144 95h12m-5-4 5 4-5 4M84 123h131m-131 9h116m-116 9h79"
                  stroke="currentColor"
                  strokeWidth="1.5"
                />
                <path d="m88 95 5 5 11-12" stroke={accent} strokeWidth="2.5" />
              </>
            ) : (
              <>
                <path
                  d="m103 92-14 13 14 13m96-26 14 13-14 13m-30-28-14 33"
                  stroke="currentColor"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M84 140h56m7 0h39"
                  stroke="currentColor"
                  strokeOpacity=".25"
                  strokeWidth="2"
                />
                <rect x="115" y="82" width="5" height="5" fill={accent} />
              </>
            )}
          </g>
        </>
      )}
    </svg>
  );
}
