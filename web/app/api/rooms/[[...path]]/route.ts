import { hostedApi } from "../../../../../rooms/host.ts";
import { roomApi } from "../../../../../rooms/api.ts";
import { store } from "../../../../../rooms/local.ts";
export function GET(request: Request) {
  if (process.env.NODE_ENV !== "production" && process.env.WARROOM_DATA)
    return roomApi(request, store(process.env.WARROOM_DATA));
  const { SUPABASE_URL, SUPABASE_KEY, WARROOM_HOST_SECRET } = process.env;
  return hostedApi(request, { SUPABASE_URL, SUPABASE_KEY, WARROOM_HOST_SECRET });
}
export const POST = GET;
