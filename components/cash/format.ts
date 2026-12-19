/** Fecha y hora cortas en hora de Lima, como siempre se mostraron en Caja. */
export const formatLima = (d: Date | null) => (d ? d.toLocaleString("es-PE", { dateStyle: "short", timeStyle: "short", timeZone: "America/Lima" }) : "—");
