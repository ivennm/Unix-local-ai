// Small decorations some themes draw on top of their colors (CSS in src/themes/*.css and styles.css).
//   HomeArt:   a picture in the top-right corner of the new-chat screen.
//   BrandMark: a mark next to "Unix" in the sidebar.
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

export function HomeArt() {
  const { theme } = useThemeState()
  if (theme === 'sakura') return <SakuraArt />
  if (theme === 'sakura-night') return <NightArt />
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
  return null
}
