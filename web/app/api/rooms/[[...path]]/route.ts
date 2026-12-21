import { after } from "next/server.js";
import { hostedApi } from "../../../../../rooms/host.ts";
import { roomApi } from "../../../../../rooms/api.ts";
import { store } from "../../../../../rooms/local.ts";
export function GET(request: Request) {
  if (process.env.NODE_ENV !== "production" && process.env.WARROOM_DATA)
    return roomApi(request, store(process.env.WARROOM_DATA));
  const { SUPABASE_URL, SUPABASE_KEY, WARROOM_HOST_SECRET, WARROOM_STORAGE_EMAIL, WARROOM_STORAGE_PASSWORD } =
    process.env;
  return hostedApi(
    request,
    {
      SUPABASE_URL,
      SUPABASE_KEY,
      WARROOM_HOST_SECRET,
      WARROOM_STORAGE_EMAIL,
      WARROOM_STORAGE_PASSWORD,
    },
    fetch,
    process.env.NODE_ENV === "production" ? after : undefined,
  );
}
export const POST = GET;
