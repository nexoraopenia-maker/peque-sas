# Nota de débito, UBL, firma y SIRE — investigación (V2-8)

**Estado:** investigación con fuentes oficiales de SUNAT. **Nada de esto está implementado ni verificado contra SUNAT, un OSE o un PSE reales.** No se inventaron endpoints ni respuestas tributarias. Lo que no pudo confirmarse se marca así.
Las fuentes son manuales de 2014–2024; antes de construir hay que confirmar la versión vigente en el portal de SUNAT.

## Nota de débito electrónica
- **Qué dice SUNAT:** la guía oficial de elaboración del XML de la nota de débito UBL 2.1 y el Anexo 8 (catálogos) definen el motivo en `//DebitNote/cac:DiscrepancyResponse/cbc:ResponseCode` (obligatorio). Catálogo 10 para débito: **01 intereses por mora, 02 aumento en el valor, 03 penalidades**. Hay una **tensión entre fuentes** sobre «penalidades» (el Reglamento de Comprobantes de Pago la admite en un caso excepcional del adquirente; la página de SUNAT la excluye en la modalidad desde sistemas del contribuyente): decidir con el contador del cliente y no ofrecer el motivo 03 hasta aclararlo.
- **Fuentes:** [Nota de Débito Electrónica (SUNAT)](https://cpe.sunat.gob.pe/tipos_de_comprobantes/nota_de_debito) · [Guía XML Nota de Débito UBL 2.1](https://cpe.sunat.gob.pe/sites/default/files/inline-files/guia+xml+nota%20de%20d%C3%A9bito+version%202-1+1+0_0_0%20(2).pdf) · [Anexo 8 – catálogos](https://www.sunat.gob.pe/legislacion/superin/2017/anexoVII-117-2017.pdf).
- **Nubefact (PSE configurado hoy):** el código que usa el proyecto es 1 factura, 2 boleta, 3 nota de crédito (`lib/sunat/nubefact.ts`). Una copia de terceros de su guía sugiere `tipo_de_comprobante` 4 para nota de débito y motivos 1, 2 y 3, pero **no se encontró la página oficial de Nubefact**: confirmar en su centro de ayuda y con una cuenta de pruebas antes de codificar.

### Por qué no se implementó en esta fase
La tabla `SunatDocument` tiene la restricción `SunatDocument_kind_check CHECK (kind IN ('BOLETA','FACTURA','CREDIT_NOTE'))` y una clave única `(tenantId, creditedDocumentId)` pensada para una sola nota de crédito por comprobante. Aceptar `DEBIT_NOTE` obliga a **reconstruir la tabla** (SQLite no permite modificar un CHECK) o a crear una tabla paralela. Ambas son decisiones de base de datos que la regla del proyecto reserva a una autorización expresa con ensayo sobre copia y respaldo, y además la emisión real no puede probarse sin credenciales del PSE.
- **Opción recomendada:** migración que reconstruye `SunatDocument` con `DEBIT_NOTE`, motivos de débito, comprobante modificado (varias notas de débito por comprobante, a diferencia de la de crédito) y misma cola de reintentos; ensayada sobre una copia anonimizada de producción. Alternativa: tabla `SunatDebitNote` nueva (aditiva, pero duplica la cola de envío).
- **Antes de empezar:** confirmar con Nubefact el JSON exacto y probarlo en su entorno de pruebas.

## UBL 2.1 y firma digital (XML)
- La firma **XMLDSig** va en `ext:UBLExtensions/ext:UBLExtension/ext:ExtensionContent` y firma el documento completo (Invoice, CreditNote, DebitNote, resúmenes y bajas). El certificado debe ser X.509 v3, clave privada de al menos 1024 bits, con el RUC en el campo OU, comunicado previamente a SUNAT (opción «Actualización de certificado digital» del menú SOL).
- **Un PSE firma con su propio certificado**, no con el del contribuyente, y el contribuyente lo da de alta con su Clave SOL. Por eso el proyecto delega la firma al PSE (Nubefact) y **no genera ni firma XML propio**: hacerlo implicaría custodiar certificados de cada cliente y quedaría fuera de lo verificable sin certificados reales.
- Existe un servicio beta de SUNAT para pruebas de estructura XML sin certificado registrado.
- **Fuentes:** [Sistema de Emisión del Contribuyente](https://cpe.sunat.gob.pe/sistema_emision/see_contribuyente) · [Proveedor de Servicios Electrónicos (PSE)](https://cpe.sunat.gob.pe/aliados/pse) · [Manual del programador](https://cpe.sunat.gob.pe/sites/default/files/inline-files/manual_programador%20(1).pdf).
- **No confirmado:** el servicio web de envío (`billService`) y sus URL; no aparecieron en la búsqueda y no se asumen.

## SIRE (Sistema Integrado de Registros Electrónicos)
- SUNAT publica manuales de servicios web (API) de **SIRE Ventas** y **SIRE Compras** (versiones v22 a v28 encontradas): catálogo numerado de servicios con URL, parámetros y cabeceras, un servicio de seguridad como puerta de entrada y la importación de propuestas con el protocolo TUS.IO. Las URL siguen un patrón bajo `api-sire.sunat.gob.pe` con el período y el libro en la ruta.
- **No se confirmó** el detalle de autenticación de SIRE (el manual separado de validación de comprobantes habla de un token desde `api-seguridad.sunat.gob.pe` con credenciales creadas en SOL, pero es otro servicio).
- **Fuentes:** [Manual API SIRE Ventas v25](https://cpe.sunat.gob.pe/sites/default/files/inline-files/Manual%20de%20servicios%20Web%20Api%20-%20SIRE_Ventas%20v25.pdf) · [Manual API SIRE Compras v28](https://cpe.sunat.gob.pe/sites/default/files/inline-files/Manual%20de%20servicios%20Web%20Api%20-%20SIRE_Compras%20v28.pdf).
- **Alcance sugerido (no hecho):** exportar el registro de ventas del sistema en el formato que pida SIRE Ventas para que el contador lo cargue; integrar la API requiere credenciales SOL de cada cliente y pruebas reales.

## Qué falta para declarar la facturación operativa
Emisión, aceptación y consulta de comprobantes reales con un PSE contratado (hoy solo existe el proveedor simulado MOCK y el adaptador Nubefact sin verificar), según `CLAUDE.md`: «No declarar integración operativa hasta comprobar emisión, aceptación y consulta de comprobantes reales».
