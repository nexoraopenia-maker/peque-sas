// Productos de ejemplo que siembra una demo (los usa la siembra, la conversión y la limpieza del catálogo de ejemplo). Datos ficticios.
export const DEMO_PRODUCTS = [
  { name: "Gaseosa 500 ml", sku: "BEB-001", priceCents: 350, stock: 60, minStock: 10 },
  { name: "Agua mineral 625 ml", sku: "BEB-002", priceCents: 200, stock: 80, minStock: 15 },
  { name: "Jugo de naranja", sku: "BEB-003", priceCents: 400, stock: 40, minStock: 8 },
  { name: "Galletas surtidas", sku: "SNK-001", priceCents: 150, stock: 100, minStock: 20 },
  { name: "Papas fritas", sku: "SNK-002", priceCents: 250, stock: 70, minStock: 12 },
  { name: "Chocolate pequeño", sku: "SNK-003", priceCents: 180, stock: 90, minStock: 15 },
  { name: "Calcetines antideslizantes", sku: "ACC-001", priceCents: 800, stock: 30, minStock: 5 },
  { name: "Bolsa sorpresa de cumpleaños", sku: "CUM-001", priceCents: 1200, stock: 25, minStock: 5 },
] as const;
