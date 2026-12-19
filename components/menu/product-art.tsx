/* eslint-disable @next/next/no-img-element -- la foto sale de una ruta propia (privada o pública con sus propias reglas) y las ilustraciones son SVG estáticos */
import { Stage } from "./stage";
import type { VisualChoice } from "@/lib/menu/composition";
import type { Template } from "@/lib/menu/presets";
import { cn } from "@/lib/utils";

/**
 * Imagen de un producto de la carta, en este orden: 1) su foto, si el local subió una; 2) el plato dibujado con su composición de partida (helado, hamburguesa,
 * waffle… configurables); 3) una ilustración propia elegida por el nombre. Así nunca hay cajas vacías. Lo dibujado se rotula como ilustración, no como foto.
 */
/** En la miniatura se acerca el dibujo: el lienzo del configurador deja aire para tres bolas o un vaso alto y, sin acercar, el helado se vería diminuto. [escala, origen] */
const ZOOM: Partial<Record<Template, [number, string]>> = { ICE_CREAM: [1.7, "50% 62%"], SHAKE: [1.45, "50% 58%"], DRINK: [1.45, "50% 58%"], DESSERT: [1.3, "50% 58%"], WAFFLE: [1.1, "50% 55%"] };

export function ProductArt({ name, photoUrl, illustration, template, visual, className, rounded = "rounded-xl" }: {
  name: string; photoUrl?: string | null; illustration: string; template?: Template | null; visual?: VisualChoice[] | null; className?: string; rounded?: string;
}) {
  const box = cn("relative overflow-hidden bg-muted", rounded, className);
  if (photoUrl) return <div className={box}><img src={photoUrl} alt={`Foto de ${name}`} loading="lazy" decoding="async" className="size-full object-cover" data-testid="product-photo" /></div>;
  if (visual?.length && template && template !== "GENERIC") return (
    <div className={cn(box, "bg-[radial-gradient(circle_at_50%_40%,#fff7ed,#fde2c4)] dark:bg-[radial-gradient(circle_at_50%_40%,#3b2a1d,#1f1510)]")} data-testid="product-drawing">
      <div className="absolute inset-0 flex items-center justify-center p-[5%]"><div className="aspect-square h-full max-w-full" style={ZOOM[template] ? { transform: `scale(${ZOOM[template]![0]})`, transformOrigin: ZOOM[template]![1] } : undefined}><Stage template={template} choices={visual} label={`Ilustración de ${name}`} still /></div></div>
    </div>
  );
  return <div className={box}><img src={illustration} alt={`Ilustración de ${name}`} loading="lazy" decoding="async" className="size-full object-cover" data-testid="product-illustration" /></div>;
}
