/**
 * Cuerpo JSON de un servicio EXTERNO (Meta, Mercado Pago, el PSE de SUNAT) o de un doble de pruebas: no tiene esquema conocido y NUNCA se confía en él.
 * Por eso es el único lugar donde se admite `any`: todo valor que se lee de aquí se comprueba (typeof, Array.isArray, longitudes) antes de usarse.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- JSON de terceros sin esquema; se lee solo con comprobaciones defensivas
export type ExternalJson = Record<string, any>;
