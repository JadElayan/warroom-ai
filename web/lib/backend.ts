import { HOSTED, type Backend } from "../../src/supabase.ts";

// The hosted project unless this deployment points at its own (self-hosting).
const url = process.env.NEXT_PUBLIC_WARROOM_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_WARROOM_SUPABASE_KEY;
export const backend: Backend = url && key ? { url, key } : HOSTED;
