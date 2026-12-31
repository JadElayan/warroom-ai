import type { RoomEvent } from "../src/room.ts";
import type { FunctionReference } from "./function-contracts.ts";
import type { ComponentReference } from "./component-contracts.ts";
import type { DatabaseReference } from "./database-contracts.ts";
import type { ContractReference } from "./contracts.ts";
import type { TypeReference } from "./type-contracts.ts";
import type { ResolutionPlan } from "./resolution-plans.ts";
export type Session = { group?: string; room: string; member: string; token: string; name?: string };
export type Member = {
  id: string;
  name: string;
  synced: string | null;
  agent?: string;
  checkout?: string;
  detects?: boolean;
};
export type Desktop = { agent: "claude" | "codex"; id: string; at: number; resume: boolean };
export type Question = {
  mode?: "continue" | "edit";
  desktop?: string;
  id: string;
  at: number;
  text: string;
  agent: "codex" | "claude";
  started?: number;
  reply?: string;
};
export type PrivateMember = Member & {
  chat?: Question[];
  desktop?: Desktop;
  credential: string;
  agentKey: string | null;
  recovery?: string;
  recoveredCredential?: string;
  pairing?: { digest: string; expires: number };
};
export type Work = {
  prompts: string[];
  files: string[];
  commits: string[];
  firstEdits: Record<string, number>;
  /** Files committed since their last edit. Teammates can edit these after pulling. */
  committed?: Record<string, { commit: string; seq: number }>;
  updatedAt: string;
  changed?: string;
};
export type Order = {
  observed?: import("./integration.ts").Signals;
  automatic?: "prompt" | "plan";
  work?: Work;
  finishedAt?: string;
  summary?: string;
  focus?: boolean;
  releasedBy?: string;

  id: string;
  title: string;
  acceptance: string;
  after: string;
  additional?: string[];
  minutes?: number;
  intent?: {
    files: string[];
    topics: string[];
    needs: string[];
    provides: string[];
    contracts?: ContractReference[];
    typeContracts?: TypeReference[];
    databaseContracts?: DatabaseReference[];
    functionContracts?: FunctionReference[];
    componentContracts?: ComponentReference[];
    componentRevision?: number;
    functionRevision?: number;
    until: number;
    priority: Record<string, number>;
  };
  override?: { file: string; id: string; until: number }[];
  owner: string | null;
  assignee?: string;
  done: boolean;
  artifact: string;
  preview?: { pr: string; state: string; summary: string; checked?: number; sha?: string; url?: string };
};
export const kinds = ["question", "reply", "conflict", "dependency", "review", "proposal", "coordinate"] as const;
export type Message = {
  id: string;
  from: string;
  to: string;
  kind: (typeof kinds)[number];
  text: string;
  parent?: string;
  depth: number;
  at: number;
};
export type Room = {
  resolutionPlans?: ResolutionPlan[];
  group?: string;
  id: string;
  name: string;
  goal: string;
  deadline: string;
  repo: string;
  invite: string;
  members: PrivateMember[];
  orders: Order[];
  events: { member: string; message: string; artifact: string; at: string }[];
  probes?: { id: string; from: string; to: string; sent: string; received?: string }[];
  files?: {
    id: string;
    member: string;
    name: string;
    size: number;
    image?: string;
    digest?: string;
    description?: string;
    readableText?: boolean;
  }[];
  resources?: Record<string, string>;
  messages?: Message[];
  feed?: RoomEvent[];
};
export type Board = Omit<Room, "members" | "invite"> & {
  members: Member[];
  invite?: string;
  realtime?: Realtime;
  integrationNotes?: string[];
};
export type Realtime = { url: string; key: string; topic: string };
export type Store = {
  atomicRevision?: boolean;
  revision?: (id: string) => number | undefined;
  findRecovery: (digest: string) => string[];
  read: (key: string) => Room;
  save: (room: Room) => void;
  remove: (key: string) => void;
};
export type Fields = Record<string, unknown>;
