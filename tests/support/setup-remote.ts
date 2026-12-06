import { assertSafeTestDb } from "./guard-db";
if (process.env.RUN_REMOTE_TESTS === "1") assertSafeTestDb();
