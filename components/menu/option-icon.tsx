/* eslint-disable @next/next/no-img-element -- capas de ingrediente ya optimizadas */
import { presetOf, thumbnailOf } from "@/lib/menu/presets";

/**
 * Icono de una opción del configurador: la capa real (hamburguesa y pizza) o un dibujo con el color del ingrediente según su tipo (bola, salsa, grageas, fruta,
 * vaso…). Sin preset, una inicial sobre un círculo suave. Decorativo: el nombre de la opción ya lo dice.
 */
export function OptionIcon({ presetKey, name, className = "size-12" }: { presetKey: string | null; name: string; className?: string }) {
  const thumb = thumbnailOf(presetKey);
  if (thumb) return <img src={thumb} alt="" aria-hidden className={`${className} object-contain drop-shadow`} loading="lazy" />;
  const p = presetOf(presetKey);
  const c = p?.color ?? "#cbd5e1", c2 = p?.color2 ?? c;
  const body = (() => {
    switch (p?.shape) {
      case "scoop": return <><ellipse cx="24" cy="38" rx="13" ry="3" fill="#000" opacity=".12" /><circle cx="24" cy="24" r="13" fill={c} /><path d="M11 26c4 4 8 0 13 3s9-1 13-3" stroke="#fff" strokeOpacity=".5" strokeWidth="2" fill="none" /><circle cx="19" cy="19" r="3" fill="#fff" opacity=".45" /></>;
      case "sauce": return <path d="M10 16c4-6 24-6 28 0v4c0 4-3 4-4 8-1 4-4 4-5 0-1-3-3-3-4 1-1 5-4 5-5 0-1-4-3-4-4-1-1 4-5 3-5-1-1-4-1-6-1-11z" fill={c} />;
      case "sprinkle": return <>{[[14, 16, 30], [26, 12, -20], [33, 22, 60], [18, 28, -40], [29, 31, 10], [12, 34, 75]].map(([x, y, r], i) => <rect key={i} x={x} y={y} width="8" height="3.5" rx="1.75" fill={i % 2 ? c2 : c} transform={`rotate(${r} ${x! + 4} ${y! + 1.75})`} />)}</>;
      case "fruit": return <><circle cx="24" cy="28" r="10" fill={c} /><path d="M24 18c1-6 6-9 10-9" stroke="#3f6212" strokeWidth="2.5" fill="none" /><circle cx="20" cy="24" r="2.5" fill="#fff" opacity=".5" /></>;
      case "container": return presetKey?.includes("cup") || presetKey?.includes("glass") || presetKey?.includes("goblet") || presetKey?.includes("tall") || presetKey?.includes("mason")
        ? <path d="M13 12h22l-3 26a3 3 0 0 1-3 3H19a3 3 0 0 1-3-3z" fill={c} stroke={c2} strokeWidth="2" />
        : <><path d="M14 16h20l-10 26z" fill={c} /><path d="M17 20l12 0M19 25l9 0M15 18l10 18M33 18l-10 18" stroke={c2} strokeWidth="1.5" opacity=".7" /></>;
      case "liquid": return <><path d="M14 10h20l-3 30a3 3 0 0 1-3 3h-8a3 3 0 0 1-3-3z" fill="#fff" opacity=".35" /><path d="M15 20h18l-2 20a3 3 0 0 1-3 3h-8a3 3 0 0 1-3-3z" fill={c} /></>;
      case "cream": return <path d="M10 32c0-8 6-10 9-8 1-6 9-8 11-2 4-2 9 1 8 10z" fill={c} stroke={c2} strokeWidth="1.5" />;
      case "ice": return <><rect x="12" y="14" width="13" height="13" rx="3" fill={c} stroke={c2} transform="rotate(-10 18 20)" /><rect x="23" y="22" width="13" height="13" rx="3" fill={c} stroke={c2} transform="rotate(12 30 28)" /></>;
      case "base": return <rect x="8" y="17" width="32" height="18" rx="5" fill={c} stroke={c2} strokeWidth="2" />;
      case "size": return <text x="24" y="31" textAnchor="middle" fontSize="18" fontWeight="800" fill="#334155">{p.key.endsWith("-s") ? "S" : p.key.endsWith("-m") ? "M" : "L"}</text>;
      default: return null;
    }
  })();
  return (
    <svg viewBox="0 0 48 48" aria-hidden className={className}>
      <circle cx="24" cy="24" r="23" fill={p ? `${c}22` : "#e2e8f0"} />
      {body ?? <text x="24" y="31" textAnchor="middle" fontSize="20" fontWeight="700" fill="#475569">{name.trim().charAt(0).toUpperCase()}</text>}
    </svg>
  );
}
