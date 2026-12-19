import { createServer } from "node:http";
import { roomApi } from "../rooms/api.ts";
import { store } from "../rooms/local.ts";
import { tmp } from "./helpers.ts";
import type { AddressInfo } from "node:net";
export function roomServer(path: string, files?: Parameters<typeof roomApi>[3]) {
  const db = store(path);
  return createServer((req, res) => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const result = await roomApi(
        new Request("http://" + String(req.headers.host) + String(req.url), {
          method: req.method,
          headers: req.headers as Record<string, string>,
          body: chunks.length ? Buffer.concat(chunks) : undefined,
        }),
        db,
        undefined,
        files,
      );
      res.writeHead(result.status, Object.fromEntries(result.headers));
      res.end(Buffer.from(await result.arrayBuffer()));
    })().catch(() => {
      res.writeHead(500);
      res.end();
    });
  });
}
export async function startRelay() {
  const host = roomServer(tmp("shared"));
  await new Promise<void>((resolve) => host.listen(0, "127.0.0.1", resolve));
  return {
    url: "http://127.0.0.1:" + String((host.address() as AddressInfo).port),
    close: () => {
      host.close();
    },
  };
}

export type TestResult = import("../rooms/types.ts").Session &
  Omit<import("../rooms/types.ts").Board, "feed" | "members" | "probes"> & {
    invite: string;
    token: string;
    code: string;
    error: string;
    canManage: boolean;
    probes: { received: string }[];
    members: (import("../rooms/types.ts").Member & { pairing?: unknown })[];
    result: { serverInfo: unknown; content: { text: string }[]; isError: boolean };
    feed: { type: string; person: string }[];
    length: number;
    [key: number]: { token: string };
  };
