// Entry point: auth, CORS, the model and the daily allowances are shared (../_shared/entry.ts).
import "@supabase/functions-js/edge-runtime.d.ts";
import { serveModelFunction } from "../_shared/entry.ts";
import { createFitCheckHandler } from "./handler.ts";

export default serveModelFunction(createFitCheckHandler, "styling");
