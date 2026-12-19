import { BURGER_ELEVATION, BURGER_VIEW, PIECE_VIEW, PIZZA_VIEW, burgerLayers, dessertStack, doughOf, drinkStack, iceCreamStack, pizzaItems, scatter, shakeStack, sizeScaleOf, waffleStack, type VisualChoice } from "@/lib/menu/composition";
import type { Template } from "@/lib/menu/presets";

/**
 * Vista 2.5D del plato: capas apiladas (hamburguesa y pizza usan imágenes ya generadas; helado, waffle, malteada, postre y bebida se dibujan con SVG). Son
 * ilustraciones de referencia, no fotografías, y se rotulan así. La vista 3D (hamburguesa y pizza) vive aparte, en `stage-3d.tsx`, y se descarga solo si se pide.
 */
/* eslint-disable @next/next/no-img-element -- capas con transparencia ya optimizadas */
const sprite = (name: string) => `/food/layers/${name}.webp`;
const pct = (v: number) => `${(v * 100).toFixed(3)}%`;

export function Stage({ template, choices, label, still = false }: { template: Template; choices: VisualChoice[]; label: string; still?: boolean }) {
  if (template === "GENERIC") return null;
  return (
    <div role="img" aria-label={label} className="relative aspect-square w-full select-none" data-testid={`stage-${template}`}>
      <div className="absolute inset-0 transition-transform duration-300" style={{ transform: `scale(${sizeScaleOf(choices)})` }} data-testid="stage-size" data-scale={sizeScaleOf(choices)}>
        {template === "BURGER" && <Burger choices={choices} still={still} />}
        {template === "PIZZA" && <Pizza choices={choices} still={still} />}
        {template === "ICE_CREAM" && <IceCreamArt choices={choices} still={still} />}
        {template === "WAFFLE" && <WaffleArt choices={choices} still={still} />}
        {template === "SHAKE" && <ShakeArt choices={choices} still={still} />}
        {template === "DESSERT" && <DessertArt choices={choices} still={still} />}
        {template === "DRINK" && <DrinkArt choices={choices} still={still} />}
      </div>
    </div>
  );
}

function Burger({ choices, still }: { choices: VisualChoice[]; still: boolean }) {
  const { layers, height } = burgerLayers(choices);
  const rise = Math.cos(BURGER_ELEVATION) / BURGER_VIEW, depth = (0.95 * Math.sin(BURGER_ELEVATION)) / BURGER_VIEW, center = (height / 2) * rise, scale = Math.min(1.12, 1.9 / Math.max(1.2, height));
  return (
    <div className="absolute inset-0 transition-transform duration-300" style={{ transform: `scale(${scale})` }}>
      <span aria-hidden className="absolute left-[10%] h-[9%] w-[80%] rounded-[50%] blur-md transition-[top] duration-300" style={{ top: pct(0.5 + center + depth - 0.055), background: "radial-gradient(closest-side, rgb(0 0 0 / 0.65), transparent)" }} />
      {layers.map((l) => <img key={`${l.key}-${l.sprite}`} src={sprite(l.sprite)} alt="" loading={still ? "lazy" : undefined} draggable={false} className={`absolute inset-0 h-full w-full drop-shadow-[0_5px_4px_rgb(0_0_0/0.35)] ${still ? "" : "food-drop"}`} style={{ transform: `translateY(${pct(center - l.y * rise)})`, transition: "transform 0.3s ease" }} />)}
    </div>
  );
}

function Pizza({ choices, still }: { choices: VisualChoice[]; still: boolean }) {
  const items = pizzaItems(choices), halves = choices.some((c) => c.placement !== null);
  return (
    <div className="absolute inset-0" style={{ perspective: "1100px" }}>
      <div className="absolute inset-0 drop-shadow-[0_22px_18px_rgb(0_0_0/0.55)]" style={{ transform: "rotateX(24deg) scale(1.06)" }}>
        <img src={sprite(doughOf(choices))} alt="" loading={still ? "lazy" : undefined} draggable={false} className="absolute inset-0 h-full w-full" />
        {items.map((it) => it.kind === "cover" ? (
          <div key={it.key} className="absolute inset-0" style={{ clipPath: it.half === "LEFT" ? "inset(0 50% 0 0)" : it.half === "RIGHT" ? "inset(0 0 0 50%)" : undefined }}>
            <img src={sprite(it.preset)} alt="" loading={still ? "lazy" : undefined} draggable={false} className={`absolute inset-0 h-full w-full ${still ? "" : "food-pop"}`} />
          </div>
        ) : (
          <img key={it.key} src={sprite(it.preset)} alt="" loading={still ? "lazy" : undefined} draggable={false} className={`absolute ${still ? "" : "food-pop"}`}
            style={{ width: pct(PIECE_VIEW / PIZZA_VIEW), left: pct(0.5 + it.x / PIZZA_VIEW - PIECE_VIEW / PIZZA_VIEW / 2), top: pct(0.5 + it.z / PIZZA_VIEW - PIECE_VIEW / PIZZA_VIEW / 2), transform: `rotate(${it.rotation.toFixed(3)}rad) scale(${it.scale.toFixed(3)})` }} />
        ))}
        {halves && <span aria-hidden className="absolute bottom-[8%] left-1/2 top-[8%] border-l-2 border-dashed border-white/70" />}
      </div>
    </div>
  );
}

function IceCreamArt({ choices, still }: { choices: VisualChoice[]; still: boolean }) {
  const s = iceCreamStack(choices);
  const top = 135 - Math.max(0, s.scoops.length - 1) * 48;
  const cone = s.container.shape === "container" && s.container.key !== "ic-cup";
  // con 3 o más bolas (o una cereza encima) la torre sale del lienzo: se amplía el viewBox hacia arriba y el dibujo se encoge entero, sin cortarse
  const highest = s.scoops.length ? top - (s.fruits.some((x) => x.key === "ic-cherry") ? 56 : 48) : 0;
  const extra = Math.max(0, 6 - highest);
  return (
    <svg viewBox={`0 ${-extra} 200 ${300 + extra}`} className="absolute inset-0 h-full w-full" aria-hidden>
      <ellipse cx="100" cy="292" rx="52" ry="6" fill="rgb(0 0 0 / 0.45)" />
      {cone ? (
        <g>
          <path d="M58 150 L142 150 L100 288 Z" fill={s.container.color} stroke={s.container.color2} strokeWidth="2" />
          <g stroke={s.container.color2} strokeWidth="1.6" opacity="0.8"><path d="M70 160 L130 200M62 178 L118 232M74 150 L114 260M126 150 L86 260M138 160 L78 226M142 178 L96 250" /></g>
        </g>
      ) : (
        <g>
          <path d="M55 148 L145 148 L128 280 Q100 288 72 280 Z" fill="rgb(255 255 255 / 0.14)" stroke={s.container.color2} strokeWidth="3" />
          <path d="M60 160 L140 160" stroke={s.container.color} strokeWidth="2" opacity="0.5" />
        </g>
      )}
      {s.scoops.map((sc, i) => { const cy = 135 - i * 48; return (
        <g key={`${sc.key}-${i}`} className={still ? "" : "food-pop"} style={{ transformOrigin: `100px ${cy}px` }}>
          <circle cx="100" cy={cy} r="44" fill={sc.color} stroke="rgb(0 0 0 / 0.25)" strokeWidth="1.5" />
          <ellipse cx="84" cy={cy - 16} rx="14" ry="8" fill="white" opacity="0.28" />
          <path d={`M58 ${cy + 14} q8 14 16 2 q8 16 18 0 q8 14 16 2 q8 14 18 -2 q8 12 16 0`} fill={sc.color} stroke="rgb(0 0 0 / 0.2)" strokeWidth="1" />
        </g>); })}
      {s.scoops.length > 0 && s.sauces.map((sa, i) => <path key={sa.key} d={`M64 ${top + 8 + i * 10} q12 14 24 0 t24 0 t24 0 M68 ${top + 24 + i * 10} q10 -10 20 0 t20 0 t20 0`} fill="none" stroke={sa.color} strokeWidth="6" strokeLinecap="round" opacity="0.92" />)}
      {s.scoops.length > 0 && s.toppings.flatMap((t) => scatter(t.key, 16, 34).map((p, i) => <rect key={`${t.key}-${i}`} x={100 + p.x - 3} y={top + 4 + p.y - 1.5} width="6" height="3" rx="1.4" fill={i % 2 ? t.preset.color2 : t.preset.color} transform={`rotate(${p.r.toFixed(0)} ${100 + p.x} ${top + 4 + p.y})`} className={still ? "" : "food-pop"} />))}
      {s.scoops.length > 0 && s.fruits.map((f, i) => f.key === "ic-cherry"
        ? <g key={f.key} className={still ? "" : "food-drop"}><path d={`M100 ${top - 34} q8 -14 18 -18`} stroke="#166534" strokeWidth="2.5" fill="none" /><circle cx="100" cy={top - 28} r="9" fill={f.color} stroke="rgb(0 0 0 / 0.3)" /></g>
        : <g key={f.key} className={still ? "" : "food-drop"}>{[0, 1, 2].map((n) => <ellipse key={n} cx={126 - n * 16} cy={top + 30 + i * 4 + n * 3} rx="9" ry="6" fill={f.color} stroke="rgb(0 0 0 / 0.25)" />)}</g>)}
      {s.scoops.length === 0 && <text x="100" y="120" textAnchor="middle" fontSize="13" fill="white" opacity="0.7">Elige tus sabores</text>}
    </svg>
  );
}

function WaffleArt({ choices, still }: { choices: VisualChoice[]; still: boolean }) {
  const w = waffleStack(choices);
  const cls = still ? "" : "food-pop";
  return (
    <svg viewBox="0 0 300 260" className="absolute inset-0 h-full w-full" aria-hidden>
      <defs><clipPath id="wf-clip"><ellipse cx="150" cy="150" rx="118" ry="80" /></clipPath></defs>
      <ellipse cx="150" cy="170" rx="132" ry="88" fill="rgb(0 0 0 / 0.4)" />
      <ellipse cx="150" cy="150" rx="132" ry="88" fill="#f8fafc" opacity="0.95" />
      <ellipse cx="150" cy="150" rx="118" ry="80" fill={w.base.color} stroke={w.base.color2} strokeWidth="3" />
      <g clipPath="url(#wf-clip)" stroke={w.base.color2} strokeWidth="2.2" opacity="0.75">{Array.from({ length: 9 }, (_, i) => <path key={`h${i}`} d={`M20 ${80 + i * 16} H280`} />)}{Array.from({ length: 11 }, (_, i) => <path key={`v${i}`} d={`M${40 + i * 22} 60 V240`} />)}</g>
      {w.sauces.map((sa, i) => <path key={sa.key} clipPath="url(#wf-clip)" d={`M40 ${120 + i * 22} q20 -22 40 0 t40 0 t40 0 t40 0 t40 0 t40 0`} fill="none" stroke={sa.color} strokeWidth="8" strokeLinecap="round" opacity="0.9" className={cls} />)}
      {w.fruits.flatMap((f) => scatter(f.preset.key, f.n, 72).map((p, i) => <circle key={`${f.preset.key}-${i}`} cx={150 + p.x * 1.4} cy={150 + p.y * 0.8} r="9" fill={f.preset.color} stroke="rgb(0 0 0 / 0.3)" className={cls} />))}
      {w.scoops.map((sc, i) => <g key={`${sc.key}-${i}`} className={cls}><circle cx={128 + i * 24} cy={118 - i * 6} r="34" fill={sc.color} stroke="rgb(0 0 0 / 0.25)" strokeWidth="1.5" /><ellipse cx={116 + i * 24} cy={104 - i * 6} rx="11" ry="6" fill="white" opacity="0.3" /></g>)}
      {w.toppings.flatMap((t) => scatter(t.key, 18, 80).map((p, i) => <rect key={`${t.key}-${i}`} x={150 + p.x * 1.3 - 3} y={150 + p.y * 0.75 - 1.5} width="7" height="3.4" rx="1.5" fill={i % 2 ? t.preset.color2 : t.preset.color} transform={`rotate(${p.r.toFixed(0)} ${150 + p.x * 1.3} ${150 + p.y * 0.75})`} className={cls} />))}
    </svg>
  );
}

// ---------- Vasos (malteada y bebida) ----------
type Vessel = { d: string; top: number; liquidTop: number; liquidBottom: number; rx: number; clipBottom: number };
const VESSELS: Record<string, Vessel> = {
  "sh-glass": { d: "M56 70 L144 70 L132 270 Q100 280 68 270 Z", top: 70, liquidTop: 98, liquidBottom: 276, rx: 44, clipBottom: 276 },
  "sh-mason": { d: "M58 82 L142 82 Q148 90 148 100 L148 262 Q148 276 134 276 L66 276 Q52 276 52 262 L52 100 Q52 90 58 82 Z", top: 82, liquidTop: 112, liquidBottom: 276, rx: 42, clipBottom: 276 },
  "sh-goblet": { d: "M52 84 L148 84 Q148 168 112 190 L112 244 Q148 250 150 268 L50 268 Q52 250 88 244 L88 190 Q52 168 52 84 Z", top: 84, liquidTop: 108, liquidBottom: 188, rx: 48, clipBottom: 270 },
  "dr-glass": { d: "M50 110 L150 110 L140 270 Q100 278 60 270 Z", top: 110, liquidTop: 134, liquidBottom: 274, rx: 50, clipBottom: 274 },
  "dr-tall": { d: "M62 60 L138 60 L130 270 Q100 278 70 270 Z", top: 60, liquidTop: 88, liquidBottom: 274, rx: 38, clipBottom: 274 },
  "dr-cup": { d: "M52 150 L148 150 Q146 240 120 256 Q100 262 80 256 Q54 240 52 150 Z", top: 150, liquidTop: 164, liquidBottom: 258, rx: 48, clipBottom: 258 },
};
function VesselArt({ id, vessel, container, liquids, children, over }: { id: string; vessel: Vessel; container: { color?: string; color2?: string }; liquids: { color?: string; color2?: string }[]; children?: React.ReactNode; over?: React.ReactNode }) {
  const span = vessel.liquidBottom - vessel.liquidTop, n = Math.max(1, liquids.length);
  return (
    <g>
      <defs><clipPath id={`${id}-clip`}><path d={vessel.d} /></clipPath></defs>
      <ellipse cx="100" cy="289" rx="58" ry="6" fill="rgb(0 0 0 / 0.45)" />
      <path d={vessel.d} fill="rgb(255 255 255 / 0.1)" />
      <g clipPath={`url(#${id}-clip)`}>
        {liquids.map((l, i) => { const h = span / n, y = vessel.liquidBottom - h * (i + 1); return <rect key={i} x="40" y={y} width="120" height={h + 1} fill={l.color} className="transition-all duration-300" />; })}
        {liquids.length > 0 && <rect x="40" y={vessel.liquidTop} width="120" height="6" fill="white" opacity="0.18" />}
        {children}
        <path d="M66 80 Q60 170 70 262" stroke="white" strokeWidth="5" strokeLinecap="round" fill="none" opacity="0.22" />
      </g>
      <path d={vessel.d} fill="none" stroke={container.color2 ?? "#94a3b8"} strokeWidth="3" strokeLinejoin="round" />
      <ellipse cx="100" cy={vessel.top} rx={vessel.rx} ry="6" fill="rgb(255 255 255 / 0.12)" stroke={container.color2 ?? "#94a3b8"} strokeWidth="2" />
      {over}
    </g>
  );
}
const Straw = ({ x = 118 }: { x?: number }) => <g><path d={`M${x} 34 L${x - 16} 238`} stroke="#ef4444" strokeWidth="7" strokeLinecap="round" /><path d={`M${x} 34 L${x - 16} 238`} stroke="white" strokeWidth="7" strokeLinecap="round" strokeDasharray="7 11" /></g>;

function ShakeArt({ choices, still }: { choices: VisualChoice[]; still: boolean }) {
  const s = shakeStack(choices), v = VESSELS[s.container.key] ?? VESSELS["sh-glass"]!, cls = still ? "" : "food-pop";
  const cx = 100, topY = v.liquidTop;
  return (
    <svg viewBox="0 0 200 300" className="absolute inset-0 h-full w-full" aria-hidden>
      <Straw />
      <VesselArt id="shake" vessel={v} container={s.container} liquids={s.liquids}>
        {s.liquids.length > 0 && s.sauces.map((sa, i) => <path key={sa.key} d={`M${62 + i * 6} ${topY} q6 22 -2 46 M${138 - i * 6} ${topY} q-6 30 2 60 M100 ${topY + 6} q4 24 -3 40`} fill="none" stroke={sa.color} strokeWidth="5" strokeLinecap="round" opacity="0.9" className={cls} />)}
      </VesselArt>
      {s.liquids.length === 0 && <text x="100" y="190" textAnchor="middle" fontSize="13" fill="white" opacity="0.75">Elige tu sabor</text>}
      {s.liquids.length > 0 && s.cream && <g className={still ? "" : "food-drop"}><path d={`M${cx - 44} ${topY + 4} q-4 -20 14 -22 q4 -22 30 -14 q24 -12 34 10 q18 2 14 22 q-30 12 -92 4 Z`} fill={s.cream.color} stroke="rgb(0 0 0 / 0.18)" strokeWidth="1.5" /><path d={`M${cx - 14} ${topY - 22} q14 -22 28 0`} fill={s.cream.color} stroke="rgb(0 0 0 / 0.18)" strokeWidth="1.5" /></g>}
      {s.liquids.length > 0 && s.sauces.map((sa, i) => s.cream && <path key={`c${sa.key}`} d={`M${cx - 30} ${topY - 6 + i * 6} q10 -12 20 0 t20 0 t20 0`} fill="none" stroke={sa.color} strokeWidth="4" strokeLinecap="round" opacity="0.92" />)}
      {s.liquids.length > 0 && s.toppings.flatMap((t) => scatter(t.key, 14, 30).map((p, i) => <rect key={`${t.key}-${i}`} x={cx + p.x - 3} y={topY - 14 + p.y * 0.4 - 1.5} width="6" height="3" rx="1.4" fill={i % 2 ? t.preset.color2 : t.preset.color} transform={`rotate(${p.r.toFixed(0)} ${cx + p.x} ${topY - 14 + p.y * 0.4})`} className={cls} />))}
      {s.liquids.length > 0 && s.fruits.map((f, i) => <g key={f.key} className={still ? "" : "food-drop"}>{f.key === "sh-cherry" ? <><path d={`M${cx} ${topY - 36} q8 -14 18 -18`} stroke="#166534" strokeWidth="2.5" fill="none" /><circle cx={cx} cy={topY - 30} r="9" fill={f.color} stroke="rgb(0 0 0 / 0.3)" /></> : <path d={`M${cx - 40 + i * 6} ${topY - 4} q6 -20 22 -4 q-2 14 -12 18 q-12 -4 -10 -14 Z`} fill={f.color} stroke="rgb(0 0 0 / 0.3)" />}</g>)}
    </svg>
  );
}

function DrinkArt({ choices, still }: { choices: VisualChoice[]; still: boolean }) {
  const d = drinkStack(choices), v = VESSELS[d.container.key] ?? VESSELS["dr-glass"]!, cls = still ? "" : "food-pop";
  const topY = v.liquidTop, cx = 100;
  return (
    <svg viewBox="0 0 200 300" className="absolute inset-0 h-full w-full" aria-hidden>
      {!d.hot && <Straw x={122} />}
      {d.hot && <g stroke="white" strokeWidth="3" strokeLinecap="round" fill="none" opacity="0.5"><path d="M84 130 q-10 -14 0 -28 q10 -14 0 -28" /><path d="M104 132 q-10 -14 0 -28 q10 -14 0 -28" /><path d="M124 130 q-10 -14 0 -28 q10 -14 0 -28" /></g>}
      {d.hot && <><ellipse cx="100" cy="270" rx="86" ry="14" fill="#f1f5f9" stroke="#94a3b8" strokeWidth="2" /><path d="M148 172 q38 -6 30 28 q-6 24 -34 22" fill="none" stroke="#94a3b8" strokeWidth="9" strokeLinecap="round" /></>}
      <VesselArt id={`drink-${d.container.key}`} vessel={v} container={d.container} liquids={d.liquids}>
        {d.ice && d.liquids.length > 0 && [[78, topY + 14, 16], [112, topY + 30, 18], [92, topY + 58, 15], [120, topY + 82, 16], [80, topY + 96, 14]].map(([x, y, r], i) => <rect key={i} x={x! - r! / 2} y={y! - r! / 2} width={r} height={r} rx="4" fill="rgb(224 242 254 / 0.55)" stroke="white" strokeOpacity="0.7" strokeWidth="1.5" transform={`rotate(${i * 17 - 20} ${x} ${y})`} className={cls} />)}
        {d.liquids.length > 0 && d.syrups.map((sa, i) => <path key={sa.key} d={`M${64 + i * 8} ${topY} q6 22 -2 44 M${136 - i * 8} ${topY} q-6 28 2 56`} fill="none" stroke={sa.color} strokeWidth="5" strokeLinecap="round" opacity="0.9" className={cls} />)}
      </VesselArt>
      {d.liquids.length === 0 && <text x="100" y="200" textAnchor="middle" fontSize="13" fill="white" opacity="0.75">Elige tu bebida</text>}
      {d.liquids.length > 0 && d.foam && <ellipse cx={cx} cy={topY + 2} rx={v.rx - 6} ry="9" fill={d.foam.color} stroke={d.foam.color2} strokeWidth="1.5" className={cls} />}
      {d.liquids.length > 0 && d.whipped && <g className={still ? "" : "food-drop"}><path d={`M${cx - 30} ${topY + 2} q-4 -14 10 -16 q4 -16 22 -10 q18 -8 24 8 q12 2 10 16 q-32 8 -66 2 Z`} fill="#ffffff" stroke="rgb(0 0 0 / 0.18)" strokeWidth="1.5" /></g>}
      {d.liquids.length > 0 && d.spice && scatter(d.spice.key, 16, v.rx - 12).map((p, i) => <circle key={i} cx={cx + p.x} cy={topY + p.y * 0.12 - (d.whipped ? 12 : 0)} r="1.8" fill={i % 2 ? d.spice!.color2 : d.spice!.color} className={cls} />)}
      {d.liquids.length > 0 && d.garnish.map((g, i) => (
        <g key={g.key} className={still ? "" : "food-drop"}>
          {g.key === "dr-lemon" && <g transform={`translate(${cx + v.rx - 12} ${v.top + 4 + i * 4})`}><circle r="16" fill="#e6e04a" stroke="#a3a312" strokeWidth="2" /><path d="M0 -14 V14 M-14 0 H14 M-10 -10 L10 10 M10 -10 L-10 10" stroke="#fff7ae" strokeWidth="1.6" /></g>}
          {g.key === "dr-mint" && <g transform={`translate(${cx - 18} ${v.top - 6})`}><ellipse cx="0" cy="0" rx="14" ry="7" fill="#22a559" transform="rotate(-30)" /><ellipse cx="14" cy="-4" rx="12" ry="6" fill="#16a34a" transform="rotate(20)" /></g>}
          {g.key === "dr-cherry" && <g><path d={`M${cx + 12} ${v.top - 4} q10 -14 20 -16`} stroke="#166534" strokeWidth="2.5" fill="none" /><circle cx={cx + 12} cy={v.top - 2} r="9" fill={g.color} stroke="rgb(0 0 0 / 0.3)" /></g>}
        </g>))}
    </svg>
  );
}

// ---------- Postre ----------
function DessertArt({ choices, still }: { choices: VisualChoice[]; still: boolean }) {
  const d = dessertStack(choices), cls = still ? "" : "food-pop", b = d.base;
  const spots = [[150, 98], [122, 112], [178, 112]] as const;
  return (
    <svg viewBox="0 0 300 260" className="absolute inset-0 h-full w-full" aria-hidden>
      <defs><clipPath id="ds-clip"><ellipse cx="150" cy="170" rx="118" ry="50" /></clipPath></defs>
      <ellipse cx="150" cy="196" rx="136" ry="52" fill="rgb(0 0 0 / 0.4)" />
      <ellipse cx="150" cy="176" rx="136" ry="54" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="2" />
      <ellipse cx="150" cy="176" rx="110" ry="40" fill="none" stroke="#e2e8f0" strokeWidth="2" />
      {d.fruits.flatMap((f) => scatter(f.preset.key, f.n, 62).map((p, i) => <circle key={`${f.preset.key}-${i}`} cx={150 + p.x * 1.7} cy={186 + p.y * 0.55} r={f.preset.key === "ds-cherry" ? 7 : 8} fill={f.preset.color} stroke="rgb(0 0 0 / 0.3)" className={cls} />))}
      {b ? (
        <g className={cls}>
          {b.key === "ds-flan" ? (
            <g><path d="M96 170 Q96 112 150 112 Q204 112 204 170 Q150 184 96 170 Z" fill={b.color} stroke={b.color2} strokeWidth="2" /><path d="M104 132 Q150 100 196 132 Q190 152 176 146 Q166 160 150 148 Q134 162 124 146 Q108 152 104 132 Z" fill={b.color2} opacity="0.95" /></g>
          ) : (
            <g>
              <path d="M98 128 L204 128 L228 106 L122 106 Z" fill={b.key === "ds-cheesecake" ? "#fff3cf" : b.color} stroke={b.color2} strokeWidth="2" />
              <path d="M98 128 L204 128 L204 172 L98 172 Z" fill={b.color} stroke={b.color2} strokeWidth="2" />
              <path d="M204 128 L228 106 L228 150 L204 172 Z" fill={b.color2} stroke={b.color2} strokeWidth="2" opacity="0.85" />
              {b.key === "ds-cheesecake" && <path d="M98 156 L204 156 L204 172 L98 172 Z" fill={b.color2} />}
              {b.key === "ds-cake" && <path d="M98 142 L204 142 L204 152 L98 152 Z" fill={b.color2} />}
              {b.key === "ds-brownie" && [[116, 142], [140, 156], [170, 144], [188, 160]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="4" fill="#2f1a0e" opacity="0.7" />)}
            </g>
          )}
        </g>
      ) : <text x="150" y="150" textAnchor="middle" fontSize="13" fill="#64748b">Elige tu base</text>}
      {b && d.sauces.map((sa, i) => <path key={sa.key} clipPath="url(#ds-clip)" d={`M100 ${116 + i * 9} q12 -14 24 0 t24 0 t24 0 t24 0 t24 0`} fill="none" stroke={sa.color} strokeWidth="6" strokeLinecap="round" opacity="0.92" className={cls} />)}
      {b && d.scoops.map((sc, i) => { const [x, y] = spots[i]!; return <g key={`${sc.key}-${i}`} className={cls}><circle cx={x} cy={y} r="27" fill={sc.color} stroke="rgb(0 0 0 / 0.25)" strokeWidth="1.5" /><ellipse cx={x - 9} cy={y - 10} rx="8" ry="5" fill="white" opacity="0.3" /></g>; }).reverse()}
      {b && d.cream && <g className={still ? "" : "food-drop"}><path d="M70 150 q-6 -16 10 -20 q4 -16 22 -8 q16 -6 22 10 q12 4 8 18 q-30 8 -62 0 Z" fill="#ffffff" stroke="rgb(0 0 0 / 0.18)" strokeWidth="1.5" /></g>}
      {b && d.toppings.flatMap((t) => scatter(t.key, 16, 46).map((p, i) => <rect key={`${t.key}-${i}`} x={160 + p.x - 3} y={120 + p.y * 0.5 - 1.5} width="6" height="3" rx="1.4" fill={i % 2 ? t.preset.color2 : t.preset.color} transform={`rotate(${p.r.toFixed(0)} ${160 + p.x} ${120 + p.y * 0.5})`} className={cls} />))}
    </svg>
  );
}
