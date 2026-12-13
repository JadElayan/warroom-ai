import { act } from "./model.js";

export async function resolvePreview(pr, get = fetch) {
  const match=pr.match(/^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/([1-9]\d*)$/);
  if(!match) throw Error("Invalid GitHub PR");
  const base="https://api.github.com/repos/"+match[1]+"/"+match[2];
  async function json(path) {
    const res=await get(base+path,{headers:{Accept:"application/vnd.github+json","User-Agent":"WarRoom-preview"},redirect:"error",signal:AbortSignal.timeout(5000)});
    if(!res.ok)throw Error("GitHub returned "+res.status);
    return res.json();
  }
  const {head}=await json("/pulls/"+match[3]);
  if(!/^[a-f0-9]{40}$/.test(head?.sha))throw Error("Missing PR revision");
  const deployments=await json("/deployments?sha="+head.sha+"&per_page=20");
  const deployment=deployments.find(d=>d.sha===head.sha && /preview/i.test(d.environment) && Number.isSafeInteger(d.id));
  if(!deployment)return {state:"Waiting for preview",sha:head.sha};
  const [status]=await json("/deployments/"+deployment.id+"/statuses?per_page=1");
  if(status?.state==="success" && /^https:\/\//.test(status.environment_url))return {state:"Ready",sha:head.sha,url:new URL(status.environment_url).href};
  return {state:"Preview "+(status?.state || "pending"),sha:head.sha};
}
// Re-read after network I/O. A concurrent handoff must win over this poll.
export async function checkPreview(db,room,resolve=resolvePreview) {
  const order=room.orders.find(o=>!o.done && o.preview && (!o.preview.checked || Date.now()-o.preview.checked>60000));
  if(!order)return;
  const {pr}=order.preview;
  order.preview.checked=Date.now();
  db.save(room);
  let result;
  try {result=await resolve(pr);}catch {result={state:"Could not verify public GitHub deployment"};}
  const latest=db.read(room.id), current=latest.orders.find(o=>o.id===order.id);
  if(!current || current.done || current.preview?.pr!==pr)return;
  Object.assign(current.preview,result);
  if(result.url)act(latest,latest.members.find(m=>m.id===current.owner),{action:"finish",id:current.id,message:current.preview.summary,artifact:result.url});
  db.save(latest);
}
