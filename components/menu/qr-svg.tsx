import { qrMatrix, qrSvgPath } from "@/lib/playground/qr";

/** Código QR como SVG (se imprime nítido a cualquier tamaño). El texto es una dirección pública de la carta; no lleva datos de personas. */
export function QrSvg({ text, label, size = 160 }: { text: string; label: string; size?: number }) {
  const m = qrMatrix(text);
  return <svg role="img" aria-label={label} viewBox={`-2 -2 ${m.length + 4} ${m.length + 4}`} width={size} height={size} shapeRendering="crispEdges" className="bg-white"><path d={qrSvgPath(m)} fill="#000" /></svg>;
}
