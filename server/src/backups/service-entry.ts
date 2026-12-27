// Keep this import first in both server entry points. Library consumers of
// db.ts (account maintenance, exports, tests) must never apply a queued restore.
import { allowQueuedRestore } from "./startup.js";
allowQueuedRestore();
