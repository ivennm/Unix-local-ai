// Small decorations some themes draw on top of their colors (CSS in src/themes/*.css and styles.css).
//   HomeArt:   a picture in the top-right corner of the new-chat screen.
//   BrandMark: a mark next to "Unix" in the sidebar.
//   SideArt:   a strip above Settings in the sidebar (Tokyo Night).
//   TypingMark: shown while a reply is being written (Tokyo Night's train; else the blinking bar).
// Colors come from the theme's --art-* variables, so light and dark modes recolor the same drawing.
import { useThemeState } from './themes.js'

// A five-petal cherry blossom, petals notched at the tip, centered on (x, y).
function Blossom({ x, y, r, rot = 0, open = 1 }) {
  const p = `M0,0 C${-0.55 * r},${-0.3 * r} ${-0.62 * r},${-0.95 * r} ${-0.22 * r},${-r} L0,${-0.84 * r} L${0.22 * r},${-r} C${0.62 * r},${-0.95 * r} ${0.55 * r},${-0.3 * r} 0,0Z`
  return (
    <g transform={`translate(${x} ${y}) rotate(${rot}) scale(${open})`}>
      {[0, 72, 144, 216, 288].map((a) => (
        <path key={a} d={p} transform={`rotate(${a})`} fill="var(--art-petal)" stroke="var(--art-line)" strokeWidth={r > 10 ? 1.4 : 0.9} strokeLinejoin="round" />
      ))}
      <circle r={r * 0.2} fill="var(--art-petal-2)" />
    </g>
  )
}

// A loose petal drifting down.
const Petal = ({ x, y, s = 1, rot = 0 }) => (
  <path
    d="M0,0 C-3,-4 -2,-9 2,-10 C6,-9 6,-3 0,0Z"
    transform={`translate(${x} ${y}) rotate(${rot}) scale(${s})`}
    fill="var(--art-petal)"
    stroke="var(--art-line)"
    strokeWidth="0.6"
  />
)

const Leaf = ({ x, y, rot }) => (
  <path
    d="M0,0 C6,-6 16,-6 22,0 C16,6 6,6 0,0Z"
    transform={`translate(${x} ${y}) rotate(${rot})`}
    fill="var(--art-leaf)"
    stroke="var(--art-line)"
    strokeWidth="1.1"
  />
)

// Sakura: a hand-drawn branch coming in from the corner; at dusk a crescent moon behind it.
function SakuraArt() {
  return (
    <svg className="home-art sakura-art" viewBox="0 0 380 270" aria-hidden="true">
      <defs>
        <mask id="sakura-crescent">
          <rect width="380" height="270" fill="white" />
          <circle cx="322" cy="64" r="40" fill="black" />
        </mask>
      </defs>
      <circle className="dusk-only" cx="300" cy="78" r="44" fill="var(--art-moon)" opacity="0.95" mask="url(#sakura-crescent)" />
      <g fill="none" stroke="var(--art-branch)" strokeLinecap="round" strokeLinejoin="round">
        <path d="M392,18 C340,30 300,52 258,70 C214,88 176,96 130,112" strokeWidth="7" />
        <path d="M258,70 C250,96 240,120 226,140" strokeWidth="4" />
        <path d="M196,92 C182,72 176,58 172,40" strokeWidth="3.5" />
        <path d="M150,106 C130,120 110,138 96,160" strokeWidth="3" />
        <path d="M318,44 C312,70 314,96 322,116" strokeWidth="3.5" />
      </g>
      <g className="light-only">
        <Leaf x={232} y={80} rot={-30} />
        <Leaf x={178} y={100} rot={150} />
        <Leaf x={316} y={92} rot={60} />
      </g>
      <Blossom x={130} y={112} r={17} rot={10} />
      <Blossom x={172} y={40} r={13} rot={-14} />
      <Blossom x={226} y={142} r={15} rot={30} />
      <Blossom x={258} y={68} r={12} rot={4} />
      <Blossom x={96} y={160} r={11} rot={-20} />
      <Blossom x={322} y={118} r={14} rot={22} />
      <Blossom x={204} y={92} r={8} rot={40} />
      <Blossom x={292} y={50} r={9} rot={-8} />
      <Petal x={64} y={200} rot={-30} />
      <Petal x={150} y={196} s={0.8} rot={40} />
      <Petal x={36} y={132} s={0.9} rot={70} />
      <Petal x={268} y={196} s={1.1} rot={-60} />
    </svg>
  )
}

// A cluster of small blossoms (ink-painting style: many little flowers along a twig).
const CLUSTER = [
  [0, 0, 8, 0], [10, -7, 7, 30], [-9, -6, 6, -20], [4, 10, 7, 50], [-12, 6, 5, 15], [15, 6, 5, -40], [-2, -14, 5, 10],
]
const Cluster = ({ x, y, s = 1 }) => (
  <g transform={`translate(${x} ${y}) scale(${s})`}>
    {CLUSTER.map(([dx, dy, r, rot], i) => (
      <Blossom key={i} x={dx} y={dy} r={r} rot={rot} />
    ))}
  </g>
)

// Night Sakura: a full moon striped by clouds, an ink branch across it, blossoms and falling petals.
function NightArt() {
  const cloud = (y, x1, x2, w, c) => <path d={`M${x1},${y} L${x2},${y}`} stroke={c} strokeWidth={w} strokeLinecap="round" />
  return (
    <svg className="home-art night-art" viewBox="0 0 380 280" aria-hidden="true">
      <circle cx="250" cy="150" r="82" fill="var(--art-moon)" stroke="var(--art-moon-edge)" strokeWidth="1.5" />
      <g opacity="0.9">
        {cloud(116, 150, 262, 9, 'var(--art-cloud)')}
        {cloud(130, 196, 300, 6, 'var(--art-cloud-2)')}
        {cloud(176, 214, 352, 10, 'var(--art-cloud)')}
        {cloud(190, 178, 286, 5, 'var(--art-cloud-2)')}
        {cloud(212, 230, 322, 7, 'var(--art-cloud)')}
      </g>
      <g fill="none" stroke="var(--art-branch)" strokeLinecap="round" strokeLinejoin="round">
        <path d="M396,58 C346,66 300,74 250,90 C204,104 160,104 108,92 C80,86 56,84 30,88" strokeWidth="6" />
        <path d="M250,90 C262,112 276,126 300,136" strokeWidth="3" />
        <path d="M168,102 C156,82 148,66 146,44" strokeWidth="2.5" />
        <path d="M108,92 C96,70 92,54 94,34" strokeWidth="2" />
        <path d="M330,66 C324,44 326,28 336,14" strokeWidth="2.5" />
        <path d="M64,86 C52,104 46,118 46,134" strokeWidth="1.8" />
      </g>
      <Cluster x={300} y={138} s={1.1} />
      <Cluster x={146} y={44} />
      <Cluster x={94} y={34} s={0.85} />
      <Cluster x={336} y={16} s={0.9} />
      <Cluster x={46} y={134} s={0.8} />
      <Cluster x={204} y={102} s={0.75} />
      <Cluster x={30} y={86} s={0.7} />
      <Petal x={120} y={160} rot={20} />
      <Petal x={196} y={232} s={0.8} rot={-50} />
      <Petal x={88} y={214} s={0.9} rot={80} />
      <Petal x={352} y={240} s={0.7} rot={10} />
      <Petal x={236} y={154} s={0.8} rot={-20} />
      <Petal x={18} y={180} s={0.7} rot={60} />
    </svg>
  )
}

// ---------- Tokyo Night: a city after rain ----------
// A fixed pseudo-random sequence, so the skyline is the same on every start.
function seeded(seed) {
  let s = seed
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646
}

// Lit windows on a tower: a grid with some windows dark, some blinking off now and then.
function towerWindows(rnd, x, y, w, h, cols, rows) {
  const out = []
  const cw = w / cols
  const rh = h / rows
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const v = rnd()
      if (v < 0.45) continue
      out.push({
        x: x + c * cw + cw * 0.28,
        y: y + r * rh + rh * 0.3,
        w: cw * 0.44,
        h: rh * 0.42,
        cool: v > 0.9, // a few windows lit by screens (cyan) instead of lamps
        blink: v > 0.8 ? `${(rnd() * 7).toFixed(1)}s` : null,
      })
    }
  }
  return out
}

const CITY = (() => {
  const rnd = seeded(7)
  // [x, top, width] for the far row and the near row; everything stands on y = 250.
  const far = [[18, 150, 26], [46, 120, 22], [70, 160, 30], [104, 96, 24], [130, 138, 34], [168, 110, 20], [190, 148, 28],
    [222, 84, 26], [250, 128, 30], [284, 102, 22], [308, 140, 28], [338, 92, 24], [364, 130, 20]]
  const near = [[0, 196, 40], [44, 172, 34], [82, 206, 30], [116, 150, 40], [160, 186, 28], [192, 132, 36], [232, 176, 30],
    [266, 146, 42], [312, 190, 30], [346, 160, 36]]
  // No windows behind the signs (see TokyoArt).
  const signs = [[199, 142, 24, 48], [268, 156, 38, 20], [48, 180, 28, 24]]
  const clear = (w) => !signs.some(([x, y, sw, sh]) => w.x + w.w > x && w.x < x + sw && w.y + w.h > y && w.y < y + sh)
  const windows = near
    .flatMap(([x, top, w]) => towerWindows(rnd, x + 3, top + 8, w - 6, 250 - top - 26, Math.round(w / 9), Math.round((250 - top - 26) / 10)))
    .filter(clear)
  const stars = Array.from({ length: 22 }, () => ({ x: rnd() * 380, y: rnd() * 90, r: 0.6 + rnd() * 0.9, blink: rnd() > 0.6 ? `${(rnd() * 2.4).toFixed(1)}s` : null }))
  const rain = Array.from({ length: 34 }, () => ({ x: 20 + rnd() * 380, y: rnd() * 240, len: 8 + rnd() * 8, delay: `${(rnd() * 0.9).toFixed(2)}s` }))
  return { far, near, windows, stars, rain }
})()

// A short train: cars with lit windows, drawn from x = 0 to the right.
function Train({ cars = 3, carW = 26, h = 9, y = 0 }) {
  return (
    <g>
      {Array.from({ length: cars }, (_, i) => (
        <g key={i} transform={`translate(${i * (carW + 2)} ${y})`}>
          <rect width={carW} height={h} rx={i === cars - 1 ? 4 : 1.5} fill="var(--art-train)" stroke="var(--art-edge)" strokeWidth="0.8" />
          {Array.from({ length: Math.floor(carW / 6) }, (_, k) => (
            <rect key={k} x={3 + k * 6} y={2} width={3.4} height={h * 0.34} rx={0.5} fill="var(--art-window)" />
          ))}
          <rect y={h - 2} width={carW} height={1.2} fill="var(--neon-2)" opacity="0.8" />
        </g>
      ))}
    </g>
  )
}

function TokyoArt() {
  const { far, near, windows, stars, rain } = CITY
  return (
    <svg className="home-art tokyo-art" viewBox="0 0 380 270" aria-hidden="true">
      <defs>
        {/* Fades the drawing out to the left and the bottom, so it melts into the page. */}
        <linearGradient id="tn-fade-x" x1="0" x2="1">
          <stop offset="0" stopColor="white" stopOpacity="0" />
          <stop offset="0.35" stopColor="white" stopOpacity="1" />
        </linearGradient>
        <linearGradient id="tn-fade-y" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0.78" stopColor="white" stopOpacity="1" />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </linearGradient>
        <mask id="tn-fade">
          <rect width="380" height="270" fill="url(#tn-fade-x)" />
        </mask>
        <mask id="tn-fade-2">
          <rect width="380" height="270" fill="url(#tn-fade-y)" />
        </mask>
        <mask id="tn-crescent">
          <rect width="380" height="270" fill="white" />
          <circle cx="328" cy="40" r="20" fill="black" />
        </mask>
      </defs>
      <g mask="url(#tn-fade)">
        <g mask="url(#tn-fade-2)">
          {stars.map((s, i) => (
            <circle key={i} className={s.blink ? 'blink' : undefined} style={s.blink ? { animationDelay: s.blink } : undefined} cx={s.x} cy={s.y} r={s.r} fill="var(--art-moon)" opacity="0.7" />
          ))}
          <circle className="dusk-only" cx="316" cy="48" r="22" fill="var(--art-moon)" mask="url(#tn-crescent)" />
          {/* by day (light mode) a hazy sun instead of the moon */}
          <circle className="light-only" cx="316" cy="48" r="26" fill="var(--neon-3)" opacity="0.12" />
          <circle className="light-only" cx="316" cy="48" r="17" fill="var(--neon-3)" opacity="0.4" />

          {/* far towers */}
          {far.map(([x, top, w], i) => (
            <rect key={i} x={x} y={top} width={w} height={250 - top} fill="var(--art-far)" />
          ))}
          {/* a radio tower with a red light on top */}
          <g stroke="var(--art-far)" strokeWidth="2" fill="none">
            <path d="M150,250 L160,44 L170,250" />
            <path d="M153,190 L167,190 M155,140 L165,140 M157,96 L163,96" />
          </g>
          <circle className="blink" cx="160" cy="42" r="2.4" fill="var(--bad)" />

          {/* near towers */}
          {near.map(([x, top, w], i) => (
            <rect key={i} x={x} y={top} width={w} height={250 - top} fill="var(--art-near)" stroke="var(--art-edge)" strokeWidth="0.6" />
          ))}
          {windows.map((w, i) => (
            <rect
              key={i}
              className={w.blink ? 'win' : undefined}
              style={w.blink ? { animationDelay: w.blink } : undefined}
              x={w.x}
              y={w.y}
              width={w.w}
              height={w.h}
              fill={w.cool ? 'var(--art-window-2)' : 'var(--art-window)'}
              opacity="0.85"
            />
          ))}

          {/* neon: a vertical sign (夜 night, 市 market) and a horizontal one */}
          <g className="neon sign" style={{ color: 'var(--neon-2)' }}>
            <rect x="203" y="146" width="16" height="40" rx="2" fill="var(--art-near)" stroke="currentColor" strokeWidth="1.4" />
            <text x="211" y="162" fill="currentColor" fontSize="11" fontWeight="700" textAnchor="middle" fontFamily="'Yu Gothic UI', 'Meiryo', sans-serif">夜</text>
            <text x="211" y="179" fill="currentColor" fontSize="11" fontWeight="700" textAnchor="middle" fontFamily="'Yu Gothic UI', 'Meiryo', sans-serif">市</text>
          </g>
          <g className="neon sign-2" style={{ color: 'var(--neon-1)' }}>
            <rect x="272" y="160" width="30" height="12" rx="6" fill="var(--art-near)" stroke="currentColor" strokeWidth="1.3" />
            <text x="287" y="169" fill="currentColor" fontSize="8" fontWeight="700" textAnchor="middle" fontFamily="var(--font-display)">24h</text>
          </g>
          {/* two paper lanterns hanging from a string */}
          <path d="M48,182 Q61,186 74,182" stroke="var(--art-edge)" strokeWidth="0.8" fill="none" />
          <g className="neon" style={{ color: 'var(--neon-3)' }}>
            {[54, 68].map((x) => (
              <g key={x}>
                <rect x={x - 0.6} y="184" width="1.2" height="3" fill="var(--art-edge)" />
                <ellipse cx={x} cy="192" rx="4" ry="5" fill="currentColor" />
                <rect x={x - 2} y="186.6" width="4" height="1.2" fill="var(--art-edge)" />
                <rect x={x - 2} y="196.4" width="4" height="1.2" fill="var(--art-edge)" />
              </g>
            ))}
          </g>

          {/* elevated railway, with a train that comes by every so often */}
          <rect x="0" y="236" width="380" height="3" fill="var(--art-rail)" />
          {[30, 110, 190, 270, 350].map((x) => (
            <rect key={x} x={x} y="239" width="4" height="11" fill="var(--art-rail)" />
          ))}
          <g className="home-train">
            <Train cars={4} carW={30} h={10} y={225} />
          </g>

          <g className="rain" stroke="var(--art-rain)" strokeWidth="1" strokeLinecap="round">
            {rain.map((r, i) => (
              <line key={i} x1={r.x} y1={r.y} x2={r.x - 3} y2={r.y + r.len} style={{ animationDelay: r.delay }} />
            ))}
          </g>
        </g>
      </g>
    </svg>
  )
}

// Sidebar: a low strip of skyline with a train going by now and then.
const STRIP = (() => {
  const rnd = seeded(3)
  const towers = []
  for (let x = 0; x < 272; ) {
    const w = 10 + Math.round(rnd() * 14)
    towers.push({ x, w, top: 8 + Math.round(rnd() * 16) })
    x += w + 1
  }
  const windows = towers.flatMap((t) => towerWindows(rnd, t.x + 1, t.top + 3, t.w - 2, 26 - t.top - 4, Math.max(1, Math.round(t.w / 6)), Math.max(1, Math.round((26 - t.top) / 5))))
  return { towers, windows }
})()

export function SideArt() {
  const { theme } = useThemeState()
  if (theme !== 'tokyo-night') return null
  return (
    <svg className="tn-strip" viewBox="0 0 272 34" preserveAspectRatio="xMinYMax slice" aria-hidden="true">
      {STRIP.towers.map((t, i) => (
        <rect key={i} x={t.x} y={t.top} width={t.w} height={34 - t.top} fill="var(--art-far)" />
      ))}
      {STRIP.windows.map((w, i) => (
        <rect
          key={i}
          className={w.blink ? 'win' : undefined}
          style={w.blink ? { animationDelay: w.blink } : undefined}
          x={w.x}
          y={w.y}
          width={Math.max(1.4, w.w)}
          height={Math.max(1.4, w.h)}
          fill={w.cool ? 'var(--art-window-2)' : 'var(--art-window)'}
          opacity="0.7"
        />
      ))}
      <rect x="0" y="29" width="272" height="1.6" fill="var(--art-rail)" />
      <g className="train">
        <Train cars={3} carW={22} h={7} y={22} />
      </g>
    </svg>
  )
}

// While a reply is being written. Other themes keep the blinking bar.
export function TypingMark() {
  const { theme } = useThemeState()
  if (theme !== 'tokyo-night') return <span className="cursor">▍</span>
  return (
    <svg className="tn-typing" viewBox="0 0 64 14" aria-label="Writing…" role="img">
      <rect x="0" y="12" width="64" height="1.2" rx="0.6" fill="var(--art-rail)" />
      <g className="train">
        {[0, 18].map((x, i) => (
          <g key={x} transform={`translate(${x} 3)`}>
            <rect width="16" height="8" rx={i ? 3 : 1.5} fill="var(--accent)" />
            <rect className="win" x="3" y="2" width="3" height="2.6" fill="var(--on-accent)" style={{ animationDelay: `${i * 0.4}s` }} />
            <rect className="win" x="9" y="2" width="3" height="2.6" fill="var(--on-accent)" style={{ animationDelay: `${i * 0.4 + 0.2}s` }} />
          </g>
        ))}
      </g>
    </svg>
  )
}

export function HomeArt() {
  const { theme } = useThemeState()
  if (theme === 'sakura') return <SakuraArt />
  if (theme === 'sakura-night') return <NightArt />
  if (theme === 'tokyo-night') return <TokyoArt />
  return null
}

export function BrandMark() {
  const { theme } = useThemeState()
  if (theme === 'sakura') {
    return (
      <svg className="brand-mark" viewBox="-12 -12 24 24" width="18" height="18" aria-hidden="true">
        <Blossom x={0} y={0} r={11} />
      </svg>
    )
  }
  if (theme === 'sakura-night') {
    return (
      <span className="brand-seal" aria-hidden="true">
        桜
      </span>
    )
  }
  if (theme === 'tokyo-night') {
    return (
      <span className="tn-sign" aria-hidden="true">
        夜
      </span>
    )
  }
  return null
}
