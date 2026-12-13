import { randomBytes, createHash, createHmac } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, rmSync, readdirSync } from "node:fs";
import { join } from "node:path";

const key = () => randomBytes(24).toString("hex");
export const hash = value => createHash("sha256").update(value).digest("hex");
export function requireValue(ok, message, status = 400) {
  if (!ok) throw Object.assign(new Error(message), { status });
}
function label(value, max = 240) {
  requireValue(typeof value === "string" && value.trim().length && value.length <= max, "Enter a shorter, non-empty value.");
  return value.trim();
}
function link(value) {
  if (!value) return "";
  let url;
  try { url = new URL(label(value, 2048)); } catch { throw new Error("Enter a full web URL."); }
  requireValue(["https:", "http:"].includes(url.protocol), "Use an http or https link.");
  return url.href;
}
function event(room, member, message, artifact = "") {
  room.events.push({ member: member.id, message, artifact, at: new Date().toISOString() });
}
export function view(room) {
  const { members, invite, ...publicRoom } = room;
  return { ...publicRoom, members: members.map(({ credential, agentKey, recovery, recoveredCredential, ...person }) => person) };
}
function enroll(room, name) {
  requireValue(room.members.length < 40, "Room is full.");
  const token = key();
  const member = { id: key().slice(0,12), name: label(name,60), credential: hash(token), agentKey: null, synced: null };
  room.members.push(member);
  event(room, member, "Joined the room");
  return { member: member.id, token, room: room.id };
}
function recoveryToken(code,id) {
  requireValue(typeof code==="string" && /^[a-f0-9]{64}$/.test(code),"Invalid recovery key.");
  return createHmac("sha256",code).update(id).digest("hex");
}
export function protect(room,member,code) {
  const token=recoveryToken(code,room.id);
  requireValue(!member.recovery || member.recovery===hash(code),"This membership already has a recovery key.",409);
  member.recovery=hash(code);
  member.recoveredCredential=hash(token);
}
export function recover(db,code) {
  recoveryToken(code,"verify");
  const projects=[];
  for(const id of db.findRecovery(hash(code))){
    const room=db.read(id),member=room.members.find(m=>m.recovery===hash(code));
    if(member) projects.push({room:id,member:member.id,name:room.name,token:recoveryToken(code,id)});
  }
  requireValue(projects.length,"No memberships found for this key on this host.",404);
  return projects;
}
export function agentSync(room,member,agent,checkout,ack) {
  if(agent) member.agent=label(agent,100);
  if(checkout) member.checkout=label(checkout,200);
  member.synced=new Date().toISOString();
  if(ack) {
    const probe=(room.probes || []).find(p=>p.id===ack && p.to===member.id);
    requireValue(probe,"No test handoff for this member.",404);
    probe.received ||= member.synced;
  }
}
export function create(body) {
  const invite = key();
  const room = { id: key().slice(0,16), name: label(body.name,80), goal: label(body.goal,600),
    deadline: body.deadline ? label(body.deadline,80) : "", repo: link(body.repo), invite,
    members: [], orders: [], events: [] };
  const session = enroll(room, body.person);
  const host = room.members[0];
  if(body.recovery) protect(room,host,body.recovery);
  if (body.template === "demo") {
    act(room, host, {action:"add",title:"Build the demo flow",acceptance:"A teammate can open the preview and complete the main flow."});
    act(room, host, {action:"add",title:"Prepare the shot list",acceptance:"The scenes, sample data and narration are ready."});
    act(room, host, {action:"add",title:"Record the demo",acceptance:"The team can play the finished recording.",after:room.orders[0].id});
  } else if (body.template === "goal") {
    act(room, host, {action:"add",title:room.name,acceptance:room.goal.slice(0,240)});
  }
  return { room, session };
}
export function editProject(room, member, body) {
  const fields = {name:label(body.name,80),goal:label(body.goal,600),deadline:body.deadline ? label(body.deadline,80) : "",repo:link(body.repo)};
  Object.assign(room,fields);
  event(room,member,"Updated project details");
}
export function joinRoom(room, body) {
  requireValue(body.invite === room.invite, "This invitation is invalid.",403);
  if(body.recovery){
    const existing=room.members.find(m=>m.recovery===hash(body.recovery));
    if(existing)return {room:room.id,member:existing.id,token:recoveryToken(body.recovery,room.id)};
  }
  const session=enroll(room,body.person);
  if(body.recovery) protect(room,room.members.at(-1),body.recovery);
  return session;
}
export function identify(room, token, agent = false) {
  const who = room.members.find(m => m[agent ? "agentKey" : "credential"] === hash(token) || (!agent && m.recoveredCredential === hash(token)));
  requireValue(who, "Connect to this room first.",401);
  return who;
}
export function pair(member) {
  const token = key();
  member.agentKey = hash(token);
  member.synced = null;
  return token;
}
export function act(room, member, body) {
  const order = room.orders.find(o => o.id === body.id);
  if(body.action==="probe"){
    requireValue(body.to!==member.id && room.members.some(m=>m.id===body.to),"Choose another teammate.");
    room.probes ||= [];
    room.probes=room.probes.filter(p=>p.from!==member.id || p.to!==body.to);
    room.probes.push({id:key().slice(0,16),from:member.id,to:body.to,sent:new Date().toISOString()});
    return;
  }
  if (body.action === "add") {
    requireValue(room.orders.length < 200, "Order limit reached.");
    requireValue(!body.after || room.orders.some(o => o.id === body.after), "Choose an existing prerequisite.");
    const title = label(body.title);
    room.orders.push({ id: key().slice(0,12), title, acceptance: label(body.acceptance), after: body.after || "", owner: null, done: false, artifact: "" });
    event(room, member, "Added order · " + title);
  } else if (body.action === "note") {
    event(room, member, label(body.message,600));
  } else {
    requireValue(order, "Order no longer exists.",404);
    if (body.action === "claim") {
      requireValue(!order.owner || order.owner === member.id, "Already claimed. Refresh for the latest owner.",409);
      if (order.owner) return;
      order.owner = member.id;
      event(room, member, "Claimed · " + order.title);
    } else if (body.action === "finish") {
      requireValue(order.owner === member.id, "Claim this order before completing it.",403);
      if (order.done) return;
      requireValue(!order.after || room.orders.find(o => o.id === order.after)?.done, "The prerequisite is still open.",409);
      const summary = label(body.message,600);
      if(body.pr){
        requireValue(/^https:\/\/github\.com\/[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+\/pull\/[1-9][0-9]*$/.test(body.pr),"Use a GitHub pull request URL.");
        order.preview={pr:body.pr,summary,state:"Checking deployment"};
        return;
      }
      order.artifact = link(body.artifact);
      order.done = true;
      event(room, member, order.title + " · " + summary, order.artifact);
      for (const next of room.orders.filter(o => o.after === order.id)) event(room, member, "Ready to start · " + next.title, order.artifact);
    } else requireValue(false, "Unknown action.");
  }
}
export function store(dir) {
  mkdirSync(dir,{recursive:true,mode:0o700});
  function path(id) {
    requireValue(/^[a-f0-9]{16}$/.test(id),"Unknown room.",404);
    return join(dir,id + ".json");
  }
  return {
    findRecovery(digest) {return readdirSync(dir).filter(f=>/^[a-f0-9]{16}\.json$/.test(f)).map(f=>f.slice(0,-5)).filter(id=>this.read(id).members.some(m=>m.recovery===digest));},
    read(id) {
      const file = path(id);
      requireValue(existsSync(file),"Unknown room.",404);
      return JSON.parse(readFileSync(file,"utf8"));
    },
    remove(id) {
      const file = path(id);
      rmSync(join(dir,"repositories",id+".json"),{force:true});
      rmSync(file);
    },
    save(room) {
      const file = path(room.id);
      writeFileSync(file + ".tmp",JSON.stringify(room),{mode:0o600});
      renameSync(file + ".tmp",file);
    },
  };
}
