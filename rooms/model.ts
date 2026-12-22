import { apiName, endpointReaders, signals } from "./integration.ts";
import { scrub, safeSummary } from "../src/privacy.ts";
import { reservationFiles, updatePlan } from "./intent.ts";
import { schedule } from "./schedule.ts";
import { promptSteps, postSteps } from "./steps.ts";
import { needsResult, workflow } from "./workflow.ts";
import { randomBytes, createHash, createHmac } from "node:crypto";
import type { Room, Store, PrivateMember as Person, Fields, Session } from "./types.ts";
import { sendMessage } from "./updates.ts";
import { guestName } from "./guest.ts";
import { recordFunctionAssessment } from "./function-review.ts";
import { recordComponentAssessment } from "./component-review.ts";

const key = () => randomBytes(24).toString("hex");
export const hash = (value: unknown) => createHash("sha256").update(String(value)).digest("hex");
export function requireValue(ok: unknown, message: string, status = 400): asserts ok {
  if (!ok) throw Object.assign(new Error(message), { status });
}
function label(value: unknown, max = 240) {
  requireValue(
    typeof value === "string" && value.trim().length && value.length <= max,
    "Enter a shorter, non-empty value.",
  );
  return value.trim();
}
function optionalLabel(value: unknown, max: number, fallback = "") {
  if (value === undefined || (typeof value === "string" && !value.trim())) return fallback;
  return label(value, max);
}
function link(value: unknown) {
  if (!value || (typeof value === "string" && !value.trim())) return "";
  let url;
  try {
    url = new URL(label(value, 2048));
  } catch {
    throw new Error("Enter a full web URL.");
  }
  requireValue(["https:", "http:"].includes(url.protocol), "Use an http or https link.");
  return url.href;
}
function event(room: Room, member: Person, message: string, artifact = "") {
  room.events.push({ member: member.id, message, artifact, at: new Date().toISOString() });
}
export function view(room: Room) {
  const { members, invite, ...publicRoom } = room;
  return {
    ...publicRoom,
    members: members.map(
      ({ chat, desktop, credential, agentKey, recovery, recoveredCredential, pairing, ...person }) => person,
    ),
  };
}
function enroll(room: Room, name: unknown): Session {
  requireValue(room.members.length < 40, "Room is full.");
  const token = key();
  const member = {
    id: key().slice(0, 12),
    name: optionalLabel(name, 60, guestName(room.members)),
    credential: hash(token),
    agentKey: null,
    synced: null,
  };
  room.members.push(member);
  event(room, member, "Joined the room");
  return { member: member.id, token, room: room.id };
}
function recoveryToken(code: unknown, id: string) {
  requireValue(typeof code === "string" && /^[a-f0-9]{64}$/.test(code), "Invalid recovery key.");
  return createHmac("sha256", code).update(id).digest("hex");
}
export function protect(room: Room, member: Person, code: unknown) {
  const token = recoveryToken(code, room.id);
  requireValue(!member.recovery || member.recovery === hash(code), "This membership already has a recovery key.", 409);
  member.recovery = hash(code);
  member.recoveredCredential = hash(token);
}
export function recover(db: Store, code: unknown) {
  recoveryToken(code, "verify");
  const projects = [];
  for (const id of db.findRecovery(hash(code))) {
    const room = db.read(id),
      member = room.members.find((m) => m.recovery === hash(code));
    if (member)
      projects.push({
        room: id,
        member: member.id,
        name: room.name,
        group: room.group,
        token: recoveryToken(code, id),
      });
  }
  requireValue(projects.length, "No memberships found for this key on this host.", 404);
  return projects;
}
export function agentSync(room: Room, member: Person, agent: unknown, checkout: unknown, ack: unknown) {
  if (agent) member.agent = label(agent, 100);
  if (checkout) member.checkout = label(checkout, 200);
  member.synced = new Date().toISOString();
  if (ack) {
    const probe = (room.probes || []).find((p) => p.id === ack && p.to === member.id);
    requireValue(probe, "No test handoff for this member.", 404);
    probe.received ||= member.synced;
  }
}
export function create(body: Fields) {
  const invite = randomBytes(7).toString("hex").toUpperCase();
  const id = key().slice(0, 16);
  const room: Room = {
    id,
    name: optionalLabel(body.name, 80, "Untitled project " + id.slice(0, 4).toUpperCase()),
    goal: optionalLabel(body.goal, 600),
    deadline: optionalLabel(body.deadline, 80),
    group: optionalLabel(body.group, 80) || undefined,
    repo: link(body.repo),
    invite,
    members: [],
    orders: [],
    events: [],
  };
  const session = enroll(room, body.person);
  const host = room.members[0];
  requireValue(host, "Missing owner");
  if (body.recovery) protect(room, host, body.recovery);
  if (body.template === "auto" && room.goal) {
    const goal = safeSummary(room.goal);
    postSteps(room, host, promptSteps(goal), "goal", [], goal);
  } else if (body.template === "demo") {
    act(room, host, {
      action: "add",
      title: "Build the demo flow",
      acceptance: "A teammate can open the preview and complete the main flow.",
    });
    act(room, host, {
      action: "add",
      title: "Prepare the shot list",
      acceptance: "The scenes, sample data and narration are ready.",
    });
    act(room, host, {
      action: "add",
      title: "Record the demo",
      acceptance: "The team can play the finished recording.",
      after: room.orders[0]?.id,
    });
  } else if (body.template === "goal" && room.goal) {
    act(room, host, { action: "add", title: room.name, acceptance: room.goal.slice(0, 240) });
  }
  return { room, session };
}
export function editProject(room: Room, member: Person, body: Fields) {
  const fields = {
    group: body.group === undefined ? room.group : optionalLabel(body.group, 80) || undefined,
    name: optionalLabel(body.name, 80, room.name),
    goal: body.goal === undefined ? room.goal : optionalLabel(body.goal, 600),
    deadline: body.deadline === undefined ? room.deadline : optionalLabel(body.deadline, 80),
    repo: body.repo === undefined ? room.repo : link(body.repo),
  };
  Object.assign(room, fields);
  event(room, member, "Updated project details");
}
export function joinRoom(room: Room, body: Fields) {
  requireValue(body.invite === room.invite, "This invitation is invalid.", 403);
  if (body.recovery) {
    const existing = room.members.find((m) => m.recovery === hash(body.recovery));
    if (existing) return { room: room.id, member: existing.id, token: recoveryToken(body.recovery, room.id) };
  }
  if (!body.recovery && typeof body.person === "string") {
    const requested = body.person.trim().toLowerCase();
    requireValue(
      !requested || !room.members.some((m) => m.name.trim().toLowerCase() === requested),
      "Someone with that name already joined. Use Connect agent from your existing room or choose a distinct name.",
      409,
    );
  }
  const session = enroll(room, body.person);
  const last = room.members.at(-1);
  if (body.recovery && last) protect(room, last, body.recovery);
  return session;
}
export function identify(room: Room, token: string, agent = false) {
  const who = room.members.find(
    (m) => m[agent ? "agentKey" : "credential"] === hash(token) || (!agent && m.recoveredCredential === hash(token)),
  );
  requireValue(who, "Connect to this room first.", 401);
  return who;
}
export function pair(member: Person) {
  const token = key();
  member.agentKey = hash(token);
  delete member.pairing;
  delete member.desktop;
  delete member.checkout;
  delete member.agent;
  member.synced = null;
  return token;
}

export function issuePairing(member: Person) {
  const code = key();
  member.pairing = { digest: hash(code), expires: Date.now() + 5 * 60_000 };
  return code;
}

export function redeemPairing(room: Room, code: unknown) {
  requireValue(typeof code === "string", "Missing pairing link.");
  const digest = hash(code);
  const member = room.members.find((m) => m.pairing?.digest === digest);
  requireValue(
    member && (member.pairing?.expires ?? 0) > Date.now(),
    "Generate a fresh pairing link in Connect agent.",
    403,
  );
  return { member: member.id, room: room.id, token: pair(member) };
}
export function act(room: Room, member: Person, body: Fields, now = Date.now()) {
  if (body.action === "component-assess") {
    requireValue(
      Object.keys(body).every((key) => ["action", "candidate", "verdict"].includes(key)),
      "Submit only the candidate and verdict.",
    );
    recordComponentAssessment(room, member, body.candidate, body.verdict);
    return;
  }
  if (body.action === "function-assess") {
    requireValue(
      Object.keys(body).every((key) => ["action", "candidate", "verdict"].includes(key)),
      "Submit only the candidate and verdict.",
    );
    recordFunctionAssessment(room, member, body.candidate, body.verdict);
    return;
  }
  if (body.action === "message") {
    sendMessage(room, member, body);
    return;
  }
  if (body.action === "describeFile") {
    const file = room.files?.find((item) => item.id === body.id);
    requireValue(file, "Unknown attachment.", 404);
    requireValue(
      file.member === member.id || room.members[0]?.id === member.id,
      "Only the uploader or project owner can edit this description.",
      403,
    );
    const description = optionalLabel(body.description, 180);
    requireValue(safeSummary(description) === description, "Keep secrets and links out of the description.");
    file.description = description;
    return;
  }
  if (body.action === "resource") {
    const kind = label(body.kind, 30);
    requireValue(["PRD", "Environment", "Deployment", "Slides", "Demo", "Pitch"].includes(kind), "Invalid resource");
    const url = link(body.url);
    requireValue(
      url.startsWith("https://") && !new URL(url).username && !new URL(url).password,
      "Use an HTTPS reference without credentials",
    );
    if (kind === "Environment")
      requireValue(!new URL(url).search && !new URL(url).hash, "Link to the vault page, never include access tokens.");
    room.resources ??= {};
    room.resources[kind] = url;
    event(room, member, "Updated " + kind, url);
    return;
  }
  const order = room.orders.find((o) => o.id === body.id);
  if (body.action === "probe") {
    requireValue(body.to !== member.id && room.members.some((m) => m.id === body.to), "Choose another teammate.");
    room.probes ||= [];
    room.probes = room.probes.filter((p) => p.from !== member.id || p.to !== body.to);
    room.probes.push({ id: key().slice(0, 16), from: member.id, to: String(body.to), sent: new Date().toISOString() });
    return;
  }
  if (body.action === "add") {
    requireValue(room.orders.length < 200, "Order limit reached.");
    requireValue(!body.after || room.orders.some((o) => o.id === body.after), "Choose an existing prerequisite.");
    const title = label(body.title);
    room.orders.push(
      updatePlan(
        room.orders,
        {
          id: key().slice(0, 12),
          title,
          acceptance: label(body.acceptance),
          after: body.after ? label(body.after) : "",
          owner: null,
          done: false,
          artifact: "",
        },
        body,
        now,
      ),
    );
    event(room, member, "Added order · " + title);
  } else if (body.action === "note") {
    event(room, member, label(body.message, 600));
  } else {
    requireValue(order, "Order no longer exists.", 404);
    if (body.action === "reserve") {
      const requested = body.files ?? [body.file];
      requireValue(
        Array.isArray(requested) &&
          requested.length > 0 &&
          requested.length <= 10 &&
          requested.every((f) => typeof f === "string"),
        "Provide a file.",
      );
      const existing = order.intent;
      let observationChanged = false;
      if (body.observed !== undefined) {
        const parsed = signals.safeParse(body.observed);
        requireValue(
          parsed.success &&
            [...parsed.data.api, ...parsed.data.db, ...(parsed.data.react ?? [])].every((r) =>
              requested.includes(r.evidenceFile),
            ),
          "Invalid integration evidence.",
        );
        const fresh = existing && existing.until > now ? order.observed : undefined;
        const kept = (r: { evidenceFile: string }) => !requested.includes(r.evidenceFile);
        const react = [...(parsed.data.react ?? []), ...(fresh?.react?.filter(kept) ?? [])].slice(0, 8);
        const next = {
          api: [...parsed.data.api, ...(fresh?.api.filter(kept) ?? [])].slice(0, 6),
          db: [...parsed.data.db, ...(fresh?.db.filter(kept) ?? [])].slice(0, 6),
          ...(react.length ? { react } : {}),
        };
        const value = next.api.length || next.db.length || react.length ? next : undefined;
        observationChanged = JSON.stringify(value) !== JSON.stringify(order.observed);
        if (value) order.observed = value;
        else delete order.observed;
      } else if (existing && existing.until <= now) delete order.observed;
      const manual = existing?.needs.filter((n) => !n.startsWith("import:")) ?? [];
      const discovered = reservationFiles.optional().safeParse(body.imports);
      requireValue(discovered.success, "Invalid import references.");
      const needs = discovered.data
        ? [...manual, ...discovered.data.filter((f) => f.length <= 90).map((f) => "import:" + f.toLowerCase())].slice(
            0,
            10,
          )
        : existing?.needs;
      if (
        existing &&
        !observationChanged &&
        JSON.stringify(existing.needs) === JSON.stringify(needs) &&
        existing.until > now + 15 * 60000 &&
        requested.every((f) => existing.files.includes(f))
      ) {
        requireValue(!order.done && !order.preview && order.owner === member.id, "Choose your own open order.", 403);
        return;
      }
      const files = [
        ...new Set([...(existing && existing.until > now ? existing.files : []), ...requested.map(String)]),
      ];
      body = {
        action: "intent",
        topics: existing?.topics,
        needs,
        provides: existing?.provides,
        files,
      };
    }
    if (body.action === "intent" || body.action === "release" || body.action === "override") {
      requireValue(!order.done && !order.preview && order.owner === member.id, "Choose your own open order.", 403);
      if (body.action === "intent") {
        if (body.expectedComponentRevision !== undefined) {
          requireValue(
            typeof body.expectedComponentRevision === "number" &&
              Number.isSafeInteger(body.expectedComponentRevision) &&
              body.expectedComponentRevision >= 0,
            "Invalid component plan revision.",
          );
          requireValue(
            body.expectedComponentRevision === (order.intent?.componentRevision ?? 0),
            "Component plan changed; rediscover the sites.",
            409,
          );
        }
        const planned = updatePlan(room.orders, order, body, now);
        Object.assign(order, planned);
        if (order.observed) {
          const active = (r: { evidenceFile: string }) => order.intent?.files.includes(r.evidenceFile);
          order.observed.api = order.observed.api.filter(active);
          order.observed.db = order.observed.db.filter(active);
          if (order.observed.react) order.observed.react = order.observed.react.filter(active);
          if (!order.observed.api.length && !order.observed.db.length && !order.observed.react?.length)
            delete order.observed;
        }
        for (const other of room.orders) if (other.owner === member.id) other.focus = order === other;
      } else if (body.action === "release") {
        if (order.intent) {
          order.intent.until = 0;
          order.intent.files = [];
        }
        delete order.observed;
        delete order.override;
      } else {
        const hold = workflow(room, now).find((i) => i.order === order);
        requireValue(hold?.file && hold.waitingOn, "There is no active file hold.");
        order.override = [
          ...(order.override ?? []).filter((x) => x.until > now),
          { file: hold.file, id: hold.waitingOn.id, until: now + 30 * 60000 },
        ];
      }
      event(room, member, body.action + " · " + order.title);
    } else if (body.action === "reorder") {
      requireValue(!order.done && !order.preview, "Only pending orders can change prerequisites.");
      requireValue(
        order.owner === member.id || room.members[0]?.id === member.id,
        "Ask the owner to change this order.",
        403,
      );
      const after = body.after ? room.orders.find((o) => o.id === body.after) : undefined;
      requireValue(!body.after || after, "Choose a prerequisite.");
      Object.assign(order, updatePlan(room.orders, { ...order, after: after?.id ?? "" }, body, now));
      event(room, member, "Changed prerequisite for " + order.title + " · " + (after?.title ?? "None"));
    } else if (body.action === "focus") {
      requireValue(!order.done && order.owner === member.id, "Select your own open order.", 403);
      for (const o of room.orders) if (o.owner === member.id) o.focus = o.id === order.id;
    } else if (body.action === "claim") {
      requireValue(!order.owner || order.owner === member.id, "Already claimed. Refresh for the latest owner.", 409);
      if (order.owner) return;
      order.owner = member.id;
      event(room, member, "Claimed · " + order.title);
    } else if (body.action === "finish") {
      requireValue(order.owner === member.id, "Claim this order before completing it.", 403);
      const needsLink = needsResult(room.orders, order);
      if (order.done && (order.artifact || !needsLink)) return;
      requireValue(!schedule(room.orders, now).pending(order).length, "The prerequisite is still open.", 409);
      const summary = scrub(label(body.message, 600));
      if (body.pr) {
        requireValue(!order.done, "Attach a working preview URL to this completed step.");
        requireValue(!body.artifact, "Choose either a PR or a manual result link.");
        requireValue(
          typeof body.pr === "string" &&
            /^https:\/\/github\.com\/[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+\/pull\/[1-9][0-9]*$/.test(body.pr),
          "Use a GitHub pull request URL.",
        );
        order.preview = { pr: body.pr, summary, state: "Checking deployment" };
        return;
      }
      requireValue(
        !order.preview ||
          (body.verifiedPreview === true && order.preview.state === "Ready" && body.artifact === order.preview.url),
        "Wait for the submitted PR preview.",
        409,
      );
      const result = link(body.artifact);
      if (needsLink && !(order.automatic && !order.done && !result)) {
        requireValue(
          result && new URL(result).protocol === "https:" && !new URL(result).username && !new URL(result).password,
          "Recording needs a shared HTTPS preview or a public GitHub PR.",
          409,
        );
      }
      requireValue(
        workflow(room, now).find((i) => i.order.id === order.id)?.status !== "On hold",
        "This step is still on hold.",
        409,
      );
      const before = schedule(room.orders, now);
      const downstream = new Set(before.children.get(order.id));
      const waiting = new Set(
        workflow(room, now)
          .filter((i) => i.waitingOn === order)
          .map((i) => i.order),
      );
      order.artifact = result;
      order.done = true;
      order.finishedAt = new Date().toISOString();
      order.summary = summary;
      event(room, member, order.title + " · " + summary, order.artifact);
      for (const item of workflow(room, now)) {
        const next = item.order;
        if (next.done || item.status === "Up next") continue;
        if (!downstream.has(next) && !waiting.has(next)) continue;

        if (order.focus && next.owner === member.id && downstream.has(next)) {
          order.focus = false;
          next.focus = true;
        }
        if (item.status === "On hold") continue;
        next.releasedBy = member.id;
        const sources = room.orders.filter((p) => p.done && p.artifact && before.parents.get(next.id)?.has(p.id));
        const handoff =
          sources.find((p) => p.preview?.state === "Ready") ?? sources.find((p) => p === order) ?? sources[0] ?? order;
        event(room, member, "Ready to start · " + next.title, handoff.artifact);
        if (next.owner && next.owner !== member.id)
          sendMessage(
            room,
            member,
            {
              to: next.owner,
              kind: "dependency",
              message: (
                (waiting.has(next) ? "Your turn. " : "") +
                handoff.title +
                " is ready for " +
                next.title +
                " " +
                handoff.artifact
              ).slice(0, 600),
            },
            true,
          );
      }
      // Work built on sample data was never blocked, so tell its owner the endpoint is ready to try.
      for (const { order: next, source, missing } of endpointReaders(room.orders, order, now)) {
        if (!next.owner || downstream.has(next)) continue;
        const check = missing.length
          ? "Missing response fields: " + missing.join(", ") + "."
          : "Check the live response.";
        sendMessage(
          room,
          member,
          {
            to: next.owner,
            kind: "dependency",
            message: (apiName(source) + " was handed off. Replace sample data in " + next.title + ". " + check).slice(
              0,
              600,
            ),
          },
          true,
        );
      }
    } else requireValue(false, "Unknown action.");
  }
}
