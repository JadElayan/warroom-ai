import { RealtimeClient, REALTIME_SUBSCRIBE_STATES } from "@supabase/realtime-js";
import type { Realtime } from "./types.ts";
// Realtime only invalidates. Even a forged broadcast cannot deliver an instruction.
export function subscribe(config: Realtime, refresh: () => void) {
  const client = new RealtimeClient(config.url.replace(/^https:/, "wss:") + "/realtime/v1", {
    params: { apikey: config.key },
  });
  let pending: ReturnType<typeof setTimeout> | undefined;
  const invalidate = () => {
    pending ??= setTimeout(() => {
      pending = undefined;
      refresh();
    }, 350);
  };
  client
    .channel(config.topic)
    .on("broadcast", { event: "changed" }, invalidate)
    .subscribe((status) => {
      if (status === REALTIME_SUBSCRIBE_STATES.SUBSCRIBED) invalidate();
    });
  return () => {
    clearTimeout(pending);
    void client.disconnect();
  };
}
