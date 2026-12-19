import { useState } from "react";
import { Moon, Sun } from "lucide-react";

// A single self-contained engraving. Reuse window, tree and masonry shapes
// instead of loading a different image at each screen size.
function Grove({
  count,
  y,
  height,
  color,
  seed = 0,
}: {
  count: number;
  y: number;
  height: number;
  color: string;
  seed?: number;
}) {
  return (
    <g fill={color}>
      {Array.from({ length: count }, (_, i) => {
        const x = (i * 1040) / count - 60,
          size =
            ((0.4 + 0.6 * Math.abs(Math.cos(i * 24 + seed))) * height) / 180;
        return (
          <use
            key={i}
            href="#pine"
            transform={
              "translate(" +
              x +
              " " +
              (y + 13 * Math.sin(i * 1.7) + 15 * Math.cos(x / 100)) +
              ") scale(" +
              size +
              ")"
            }
          />
        );
      })}
    </g>
  );
}
function CampusHall() {
  return (
    <g>
      {[0, 1].map((side) => (
        <g
          key={side}
          transform={side ? "translate(900 0) scale(-1 1)" : undefined}
        >
          <path d="M87 458H422V630H87z" fill="var(--wall)" />
          <path d="M57 464l53-64h293l33 64" fill="var(--roof)" />
          <path d="M110 400h298v6H109zM65 457h372v5H65z" fill="var(--tile)" />
          {[122, 222, 322].map((x) => (
            <g key={x} transform={"translate(" + x + " 433)"}>
              <path d="M-16 21v-26L0-18 16-5v26" fill="var(--trim)" />
              <path d="M-21-3 0-23 21-3 0-15" fill="var(--shadow)" />
              <path d="M-8 17V-3H8v20" fill="var(--pane)" />
            </g>
          ))}
          <path
            d="M87 469h307v8H87zM87 538h294v7H87zM80 609h306v19H80z"
            fill="var(--shadow)"
            opacity=".55"
          />
          {[102, 149, 196, 243, 290, 337].map((x) => (
            <g key={x}>
              <use href="#arch" x={x} y="483" />
              <use href="#arch" x={x} y="548" />
            </g>
          ))}
          <path d="M160 421V377H203V421" fill="var(--wall)" />
          <path d="M158 377h48v9h-48" fill="var(--shadow)" />
          <path d="M140 622V460l41-35 41 35v162" fill="var(--trim)" />
          <path d="M130 464l51-48 51 48-51-33" fill="var(--roof)" />
          <circle cx="181" cy="455" r="9" fill="var(--shadow)" />
          <use href="#arch" x="168" y="483" />
          <use href="#arch" x="168" y="548" />
        </g>
      ))}
      <path d="M387 512V332h126v180" fill="var(--wall)" />
      <path d="M399 336v-55h102v55" fill="var(--trim)" />
      {[413, 440, 467].map((x) => (
        <path
          key={x}
          transform={"translate(" + x + " 296)"}
          d="M0 28V9a9 9 0 0 1 18 0v19"
          fill="var(--roof)"
        />
      ))}
      <path
        d="M389 285l17-11c6-26 40-24 44-62 4 38 38 36 44 62l17 11"
        fill="var(--roof)"
      />
      <path d="M415 274q7-17 31-32l-11 32" fill="#fee5ad" opacity=".48" />
      <path stroke="var(--roof)" strokeWidth="3" d="M450 228v-61" />
      <path d="M451 169c21-11 40 12 65 2-25 24-49 3-65 15" fill="#dc623c" />
      <path d="M378 330h144v10H378zM387 342h126v11H387z" fill="var(--shadow)" />
      <path d="M398 354v95m104-95v95" stroke="var(--trim)" strokeWidth="8" />
      <circle cx="450" cy="393" r="34" fill="var(--roof)" />
      <circle cx="450" cy="393" r="29" fill="#ffe6ad" />
      {Array.from({ length: 12 }, (_, n) => (
        <path
          key={n}
          d="M450 367v4"
          stroke="#78472c"
          strokeWidth="2"
          transform={"rotate(" + n * 30 + " 450 393)"}
        />
      ))}
      <path
        d="M440 385l10 8 13-16"
        fill="none"
        stroke="#263e43"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <path fill="var(--trim)" d="M334 623V478l116-54 116 54v145" />
      <path fill="var(--roof)" d="M315 484l135-65 135 65v8H315z" />
      <path fill="var(--tile)" d="M324 479l126-59 126 59-126-49" />
      <path fill="var(--trim)" d="M338 480l112-50 112 50z" />
      <path fill="var(--wall)" d="M365 474l85-38 85 38" />
      <circle cx="450" cy="460" r="11" fill="var(--trim)" />
      <path fill="var(--shadow)" d="M347 496h206v124H347z" />
      <path fill="var(--roof)" d="M417 620v-67a33 33 0 0 1 66 0v67" />
      <path fill="var(--pane)" d="M423 616v-60a27 27 0 0 1 54 0v60" />
      <path d="M450 527v91m-28-58h56" stroke="var(--roof)" strokeWidth="4" />
      {[342, 378, 397, 491, 510, 546].map((x) => (
        <g key={x} transform={"translate(" + x + " 497)"} fill="var(--trim)">
          <path d="M-4 0h20v9h-20zm4 9h12v94H0zm-4 94h20v11h-20z" />
          <path d="M8 9h4v94H8" fill="var(--wall)" />
        </g>
      ))}
      {[0, 1, 2, 3].map((n) => (
        <path
          key={n}
          transform={"translate(" + (326 - 6 * n) + " " + (612 + n * 7) + ")"}
          d={"M0 0h" + (248 + n * 12) + "v6H0z"}
          fill="var(--trim)"
        />
      ))}
    </g>
  );
}
export function Campus() {
  const [night, setNight] = useState(false);
  return (
    <aside
      className={"campus" + (night ? " dusk" : "")}
      aria-label="Campus illustration"
    >
      <svg
        className="campusArt"
        viewBox="0 0 900 1000"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="sky" x2="0" y2="1">
            <stop stopColor="var(--sky)" />
            <stop offset=".56" stopColor="var(--haze)" />
          </linearGradient>
          <linearGradient id="pond" x2=".15" y2="1">
            <stop stopColor="var(--water)" />
            <stop offset="1" stopColor="var(--deep)" />
          </linearGradient>
          <path
            id="pine"
            d="M-4 0v-22L-39-16l20-30-17 5 22-40-15 6 20-43-10 5 19-67 19 67-10-5 20 43-15-6 22 40-17-5 20 30-35-6V0"
          />
          <g id="arch">
            <path
              fill="var(--trim)"
              d="M-4 52V13a17 17 0 0 1 34 0v39h4v4H-8v-4z"
            />
            <path fill="var(--pane)" d="M0 50V13a13 13 0 0 1 26 0v37" />
            <path
              stroke="var(--wall)"
              strokeWidth="2"
              d="M13 1v48M0 14h26M0 31h26"
            />
          </g>
          <path
            id="cloud"
            d="M0 0q6-12 40-10t49-16 58-16q8-28 55-41t83 31q30-10 49 9 20 27 54 24t65 19z"
          />
          <g id="poplar">
            <path d="M-4 0v-47h8V0" fill="var(--deep)" />
            <path d="M0-16C-65-30-14-221 0-227 22-197 60-26 0-16" />
            <path
              d="M0-18l-3-165 5 91 18-30-18 47 3 55"
              fill="var(--deep)"
              opacity=".48"
            />
          </g>
          <filter id="grain" x="0" y="0" width="100%" height="100%">
            <feTurbulence
              type="fractalNoise"
              baseFrequency=".52"
              numOctaves="3"
              stitchTiles="stitch"
            />
          </filter>
        </defs>
        <rect width="900" height="1000" fill="url(#sky)" />
        <g className="stars">
          {Array.from({ length: 56 }, (_, n) => (
            <circle
              key={n}
              cx={(n * 179) % 900}
              cy={(n * n * 17) % 310}
              r={1 + (n % 3) * 0.6}
              fill="#fff9c6"
            />
          ))}
        </g>
        <g className="orbit">
          <circle cx="288" cy="288" r="132" fill="#fffada" opacity=".16" />
          <circle cx="288" cy="288" r="104" fill="#fff9cd" />
        </g>
        <g fill="var(--cloud)" opacity=".73" className="cloudDrift">
          <use href="#cloud" x="-119" y="273" />
          <use href="#cloud" x="546" y="190" />
          <use href="#cloud" transform="translate(482 315) scale(.76 .39)" />
          <use href="#cloud" transform="translate(40 99) scale(.72 .36)" />
        </g>
        <g
          className="flock"
          stroke="var(--roof)"
          strokeWidth="3.6"
          strokeLinecap="round"
          fill="none"
        >
          {[
            [580, 244, 1],
            [621, 219, 0.7],
            [651, 250, 0.48],
            [255, 323, 0.66],
            [231, 310, 0.41],
          ].map(([x, y, k]) => (
            <path
              key={x}
              d="M-16-6Q-3-5 0 3Q4-7 17-10"
              transform={"translate(" + x + " " + y + ") scale(" + k + ")"}
            />
          ))}
        </g>
        <path
          d="M-20 365L110 315l85 57 54-12 96 64 160-52 50 11 166-94 69 36 130-80v411H-20"
          fill="var(--hill)"
        />
        <path
          d="M0 355l200 92 150-30 140 101 114-120 66 8 130-45 100 23v290H0"
          fill="var(--ridge)"
        />
        <Grove count={53} y={530} height={128} color="var(--mid)" />
        <rect y="531" width="900" height="190" fill="var(--mid)" />
        <CampusHall />
        {[25, 72, 108, 225, 258, 636, 682, 803, 846, 900].map((v, i) => (
          <use
            href="#poplar"
            key={v}
            fill={i % 3 === 0 ? "var(--leaf)" : "var(--pine)"}
            transform={
              "translate(" +
              v +
              " 624) scale(" +
              (i < 3 || i > 6 ? 1.3 : i % 2 ? 0.85 : 0.65) +
              ")"
            }
          />
        ))}
        <path d="M0 627h321l-22 20h301l-22-20h322v96H0" fill="var(--lawn)" />
        <path d="M305 648h289l-36 8H339z" fill="var(--trim)" />
        <path d="M0 672q223-25 437-3t463-7v338H0" fill="url(#pond)" />
        <path
          d="m319 683 261 2-27 66-58 21-45 127-39-110-71-58z"
          fill="var(--wall)"
          opacity=".27"
        />
        <g className="ripples" fill="var(--cloud)">
          {Array.from({ length: 60 }, (_, i) => (
            <rect
              key={i}
              x={(i * 167) % 815}
              y={687 + ((i * i * 17) % 271)}
              width={(i % 6) * 13 + 12}
              height={(i % 3) + 1.3}
              opacity={0.16 + (i % 5) * 0.09}
            />
          ))}
        </g>
        <path
          d="M0 568q92 13 173 67l188 50-292 15 79 36 153 21L0 770zM900 590L639 660l261 29"
          fill="var(--pine)"
        />
        {[
          [-20, 705, 2.8],
          [95, 698, 1.63],
          [150, 676, 0.78],
          [731, 660, 0.76],
          [796, 670, 1.4],
          [891, 694, 2.45],
        ].map(([x, y, k]) => (
          <use
            href="#pine"
            key={x}
            transform={"translate(" + x + " " + y + ") scale(" + k + ")"}
            fill="var(--deep)"
          />
        ))}
        <path
          d="M900 677q-152-8-338 46l223 8q-51 62-178 79l-137 26 280 13 150 62zM0 784l371 49-114 30 343 50L0 963"
          fill="var(--pine)"
        />
        <path
          d="M0 756q103 14 192 106l275 103 447-179v250H0"
          fill="var(--deep)"
        />
        {[
          [-10, 987, 2.3],
          [95, 966, 1.62],
          [152, 949, 1.1],
          [828, 942, 1.46],
          [896, 940, 2.19],
          [761, 930, 0.72],
        ].map(([x, y, k], i) => (
          <use
            href="#poplar"
            key={x}
            fill={i % 2 ? "var(--pine)" : "var(--leaf)"}
            transform={"translate(" + x + " " + y + ") scale(" + k + ")"}
          />
        ))}
        {[0, 1].map((n) => (
          <g key={n} transform={n ? "translate(900 0) scale(-1 1)" : undefined}>
            <path d="M0 885q117-65 225 19 93-18 206 96H0" fill="var(--deep)" />
            {Array.from({ length: 27 }, (_, i) => (
              <g
                key={i}
                transform={
                  "translate(" +
                  ((i * 61) % 350) +
                  " " +
                  (974 + (i % 3) * 23) +
                  ") rotate(" +
                  (((i * 53) % 70) - 33) +
                  ")"
                }
                stroke={i % 3 ? "var(--mid)" : "var(--lawn)"}
                strokeWidth="3"
                fill={i % 4 ? "var(--lawn)" : "#ffa457"}
              >
                <path d="M0 0v-75m0 41-16-18M0-23l12-17" />
                <ellipse cy={-76} rx="5" ry={5 + (i % 6)} />
              </g>
            ))}
          </g>
        ))}
        <rect
          width="900"
          height="1000"
          filter="url(#grain)"
          opacity=".10"
          style={{ mixBlendMode: "multiply" }}
        />
      </svg>
      <button
        type="button"
        className="skySwitch"
        aria-label="Night illustration"
        aria-pressed={night}
        title={night ? "Show sunrise" : "Show night sky"}
        onClick={() => setNight(!night)}
      >
        {night ? <Sun /> : <Moon />}
      </button>
    </aside>
  );
}
