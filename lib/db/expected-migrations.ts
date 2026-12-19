/**
 * Migraciones que ESTE código espera encontrar aplicadas (en orden). Una prueba la compara con la carpeta prisma/migrations para que no se
 * desactualice. Se usa para avisar (panel del SuperAdmin y /api/health) cuando la base de datos va por detrás del código, en lugar de fallar.
 */
export const EXPECTED_MIGRATIONS = [
  "0001_init", "0002_playground", "0003_playground_safety", "0004_daycare", "0005_billing", "0006_reservations", "0007_parent_portal", "0008_whatsapp",
  "0009_chatbot_inbox", "0010_bot_handled", "0011_marketing_loyalty", "0012_expenses", "0013_sunat", "0014_superadmin", "0015_billing", "0016_login_throttle",
  "0017_onboarding", "0018_playground_extension", "0019_modules", "0020_impersonation",
  "0021_automations", "0022_pickup_incidents",
  "0023_events", "0024_import_batches",
  "0025_time_accounts",
  "0026_ludoteca_v2",
  "0027_catalog_recipes",
  "0028_pos_caja",
  "0029_memberships",
  "0030_workshops",
  "0031_menu_qr",
  "0032_menu_templates",
  "0033_security",
  "0034_account_move_hardening",
  "0035_ux_comercial",
] as const;
