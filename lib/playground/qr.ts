import qrcode from "qrcode-generator";

/** Matriz del código QR (true = módulo oscuro). Solo se usa el codificador: el dibujo (SVG o PDF vectorial) lo hace cada salida. Corrección de errores M. */
export function qrMatrix(text: string): boolean[][] {
  const q = qrcode(0, "M");
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => q.isDark(r, c)));
}

/** Trazado SVG (una sola ruta) con los tramos horizontales de módulos oscuros; el visor lo escala sin perder nitidez. */
export function qrSvgPath(m: boolean[][]): string {
  const parts: string[] = [];
  m.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      if (!row[x]) { x++; continue; }
      let e = x; while (e < row.length && row[e]) e++;
      parts.push(`M${x} ${y}h${e - x}v1h-${e - x}z`);
      x = e;
    }
  });
  return parts.join("");
}
