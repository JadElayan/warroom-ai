const $ = id => document.getElementById(id);
const esc = value => String(value ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const sessions = () => JSON.parse(localStorage.getItem("warroom.projects") || "{}");
function remember(session) {
  const all = sessions();
  all[session.room] = {...all[session.room],...session};
  localStorage.setItem("warroom.projects",JSON.stringify(all));
}
let room, session, version = "", timer, generation = 0, submitForm;
function toast(msg) {
  $("toast").hidden=false; $("toast").textContent=msg;
  clearTimeout(timer); timer=setTimeout(()=>$("toast").hidden=true,4500);
}
async function api(path,body,token=session?.token) {
  const res=await fetch("/api/rooms"+path,{method:body ? "POST":"GET",headers:{
    ...(token ? {Authorization:"Bearer "+token}:{}),...(body ? {"Content-Type":"application/json"}:{})
  },body:body ? JSON.stringify(body):undefined});
  const result=await res.json();
  if(!res.ok) throw Object.assign(Error(result.error || "Room unavailable"),{status:res.status});
  return result;
}
const field=(key,title,options={})=>`<label>${title}<input name="${key}" maxlength="${options.max || 240}" ${options.optional?"":"required"} type="${options.type || "text"}" value="${esc(options.value || "")}" placeholder="${esc(options.placeholder || "")}"></label>`;
function modal(title,fields,action,callback) {
  $("dialogTitle").textContent=title; $("fields").innerHTML=fields; $("formError").textContent="";
  $("submit").textContent=action; $("submit").hidden=!callback; submitForm=callback;
  if(!$("dialog").open) $("dialog").showModal();
}
$("close").onclick=()=>$("dialog").close();
$("form").onsubmit=async e=>{
  e.preventDefault(); if(!submitForm)return;
  $("submit").disabled=true;
  try { await submitForm(Object.fromEntries(new FormData(e.target))); $("dialog").close(); }
  catch(err){$("formError").textContent=err.message;}
  finally {$("submit").disabled=false;}
};
const preferences = () => JSON.parse(localStorage.getItem("warroom.preferences") || "{}");
const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
function reduceMotion(){
  const value=preferences().motion || "system";
  return value === "reduce" || (value === "system" && reduced.matches);
}
function signalDiagram(){
  const nodes=[
    ["owner",215,34],["decision",58,98],["blocker",370,98],
    ["goal",55,240],["conflict",373,240],["brief",215,306],
  ];
  const paths=nodes.map(([label,x,y],i)=>{
    const conflict=label==="conflict",color=conflict?"#ff4d4d":"#ddd";
    const path=`M${x} ${y} Q${215+(x-215)*.7+24} ${170+(y-170)*.35} 215 170`;
    const dots=[0,1,2].map(j=>`<circle r="${2+j*.55}" fill="${color}"><animateMotion path="${path}" dur="4s" begin="-${i*.42+j*.8}s" repeatCount="indefinite"/></circle>`).join("");
    const width=label.length*7.3+22;
    return `<path d="${path}" fill="none" stroke="${conflict?"#823434":"#484848"}" stroke-dasharray="2 5"/>
    ${reduceMotion()?"":dots}
    <rect x="${x-width/2}" y="${y-13}" rx="13" width="${width}" height="26" fill="#111" stroke="${conflict?"#702f2f":"#303030"}"/>
    <text x="${x}" y="${y+4}" text-anchor="middle" fill="${color}">${label}</text>`;
  }).join("");
  return `<svg class="diagram" role="img" aria-label="Owner, decision, blocker, goal, conflict and brief signals converging on War Room" viewBox="0 0 430 340">
  <g fill="none" stroke="#282828"><circle cx="215" cy="170" r="153"/><circle cx="215" cy="170" r="91"/></g>
  ${paths}<circle cx="215" cy="170" r="41" stroke="#353535" fill="#0a0a0a"/><image href="/mark.svg" x="183" y="138" width="64" height="64"/></svg>`;
}
function recoveryKey(){
  let code=localStorage.getItem("warroom.recovery");
  if(!code){code=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,"0")).join("");localStorage.setItem("warroom.recovery",code);}
  return code;
}
function settings(){
  const prefs=preferences();
  document.title="Settings · War Room";
  $("main").innerHTML=`<div class="preferences"><h1>Settings</h1><p class="lead">Preferences for this browser.</p><form class="pane" id="prefs">${field("person","Default teammate name",{optional:true,max:60,value:prefs.person})}
  <label>Diagram animation<select name="motion"><option value="system">Follow device setting</option><option value="reduce">Reduce motion</option><option value="animate">Animate dots</option></select></label>
  <button class="primary">Save preferences</button></form><section class="pane"><h2>Membership recovery</h2><p>Save your private key to restore your projects on another device on this host.</p><div class="actions"><button id="backup">Show recovery key</button><button id="restore">Restore projects</button></div></section></div>`;
  $("backup").onclick=async()=>{
    try{
      const code=recoveryKey();
      for(const s of Object.values(sessions()))await api("/"+s.room+"/protect",{code},s.token);
      modal("Your private recovery key",'<label>Save in your password manager<textarea readonly>'+code+'</textarea></label><p>Anyone with this key can access your memberships.</p>',"",null);
    }catch(e){toast(e.message);}
  };
  $("restore").onclick=()=>modal("Restore memberships",field("code","Private recovery key",{type:"password",max:64}),"Restore",async({code})=>{
    if(Object.keys(sessions()).length && localStorage.getItem("warroom.recovery")!==code)throw Error("Use an empty browser profile to keep your existing identity.");
    const recovered=await api("/recover",{code});
    for(const item of recovered)remember(item);
    localStorage.setItem("warroom.recovery",code);location.hash="projects";toast("Memberships restored");
  });
  $("prefs").elements.motion.value=prefs.motion || "system";
  $("prefs").onsubmit=e=>{
    e.preventDefault();
    localStorage.setItem("warroom.preferences",JSON.stringify(Object.fromEntries(new FormData(e.target))));
    toast("Preferences saved");
  };
}
function forget(id){
  const all=sessions();delete all[id];localStorage.setItem("warroom.projects",JSON.stringify(all));
}
function editModal(s,project){
  const date=new Date(project.deadline);
  const freeText=Boolean(project.deadline) && Number.isNaN(date.getTime());
  const local=project.deadline&&!Number.isNaN(date.getTime()) ? new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16) : "";
  modal("Edit project",field("name","Project name",{max:80,value:project.name})+field("goal","Project goal",{max:600,value:project.goal})+
    field("deadline","Deadline",{type:freeText?"text":"datetime-local",optional:true,value:freeText?project.deadline:local})+field("repo","Repository URL",{type:"url",optional:true,max:2048,value:project.repo}),"Save changes",async data=>{
    if(data.deadline && !freeText)data.deadline=new Date(data.deadline).toISOString();
    await api("/"+s.room+"/edit",data,s.token);remember({...s,name:data.name});home();toast("Project updated");
  });
}
async function loadCard(s,card){
  try {
    const project=await api("/"+s.room+"/summary",undefined,s.token);
    if(!card.isConnected)return;
    card.querySelector("h2").textContent=project.name;
    card.querySelector("p").textContent=project.goal;
    if(project.name!==s.name)remember({...s,name:project.name});
    if(!project.canManage)return;
    const actions=card.querySelector(".actions");
    actions.innerHTML='<button class="edit">Edit project</button><button class="delete">Delete</button>';
    actions.querySelector(".edit").onclick=()=>editModal(s,project);
    actions.querySelector(".delete").onclick=()=>modal("Delete project?",`<p>This permanently deletes <strong>${esc(project.name)}</strong>, its room orders, and its activity for everyone. Your Git repository stays intact.</p>`+field("confirmName","Type the project name to confirm",{max:80}),"Delete project",async data=>{
      await api("/"+s.room+"/delete",data,s.token);forget(s.room);home();toast("Project deleted");
    });
  } catch(err){
    if (!card.isConnected)return;
    if(err.status===404){forget(s.room);home();return;}
    card.querySelector("p").textContent="Project details unavailable.";
  }
}

function home() {
  const list=Object.values(sessions());
  document.title="War Room · Projects";
  $("main").innerHTML=`<section class="hero"><div><h1>Your war rooms.</h1><p>Bring your team and their agents into one room. Set a goal, divide the work, and follow each handoff.</p><button class="primary" id="new">＋ New War Room</button></div>${signalDiagram()}</section><div class="bar"><h2>Your projects</h2><small>${list.length} rooms on this browser</small></div><div class="grid">${list.map(s=>`<article class="project"><button class="open-project" data-room="${esc(s.room)}"><h2>${esc(s.name || "Open room")}</h2></button><p></p><div class="actions"></div></article>`).join("") || '<p class="empty">Create a room or open an invite link to join your team.</p>'}</div>`;
  document.querySelectorAll(".project").forEach((card,i)=>loadCard(list[i],card));
  $("new").onclick=()=>modal("New War Room",field("goal","What are you shipping?",{max:600,placeholder:"A working signup flow and a demo video"})+field("person","Your name",{max:60,value:preferences().person})+
    '<label>Starting workflow<select name="template"><option value="goal">One deliverable</option><option value="demo">Build &amp; record a demo</option><option value="empty">Plan with my agent</option></select></label>'+
    '<details><summary>Project name, deadline & repository</summary>'+field("name","Room name",{optional:true,max:80})+field("deadline","Deadline",{optional:true,type:"datetime-local"})+field("repo","Repository URL",{optional:true,type:"url",max:2048})+'</details>',"Create room",async data=>{
    data.name=data.name.trim() || data.goal.trim().slice(0,64);if(data.deadline)data.deadline=new Date(data.deadline).toISOString();
    const created=await api("",{...data,recovery:recoveryKey()}); remember({...created,name:data.name});location.hash="room="+created.room;
  });
  document.querySelectorAll("[data-room]").forEach(b=>b.onclick=()=>location.hash="room="+b.dataset.room);
}

function person(id){return room.members.find(m=>m.id===id)?.name || "Unclaimed";}
function map(previousCount) {
  const owners = new Map();
  for (const m of room.members) owners.set(m.name, {label:m.name, roles:[], id:m.id});
  for (const o of room.repository?.owners || []) {
    const seat = owners.get(o.name) || {label:o.name, roles:[]};
    seat.roles.push(o.area);
    owners.set(o.name,seat);
  }
  const seats = [...owners.values()];
  const changed = new Set(room.events.slice(previousCount).map(e=>e.member));
  const rings = Math.max(1, Math.ceil(seats.length / 9));
  const radius = 162 + (rings - 1) * 96;
  const size = (radius + 75) * 2, c = size / 2;
  let art = '';
  for (const r of [54,106,...Array.from({length:rings},(_,i)=>162+i*96)]) {
    art += `<circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="#262626"/>`;
  }
  const nodes = seats.map((seat,i)=>{
    const ring=Math.floor(i/9), n=Math.min(9,seats.length-ring*9);
    const a=2*Math.PI*(i%9)/n-Math.PI/2+ring*.2;
    const r=162+ring*96, x=c+r*Math.cos(a), y=c+r*Math.sin(a);
    const path=`M ${x} ${y} Q ${c+(x-c)*.6-Math.sin(a)*28} ${c+(y-c)*.6+Math.cos(a)*28} ${c} ${c}`;
    const beads=[.34,.56,.76].map((t,j)=>{
      const u=1-t, bend=2*u*t*28;
      return `<circle cx="${c+(x-c)*(u*u+1.2*t*u)-Math.sin(a)*bend}" cy="${c+(y-c)*(u*u+1.2*t*u)+Math.cos(a)*bend}" r="${1.6+j*.45}" fill="#aaa"/>`;
    }).join("");
    art+=`<path d="${path}" fill="none" stroke="#565656" stroke-dasharray="2 5"/>${beads}${changed.has(seat.id)&&!reduceMotion()?`<circle r="3" fill="#fafafa"><animateMotion dur="1.4s" repeatCount="2" path="${path}" fill="freeze"/></circle>`:""}`;
    const roles=seat.roles.join(", "), label=seat.label.slice(0,18), w=Math.max(66,label.length*7.4+20);
    return `<g><title>${esc(seat.label)}${roles?" · "+esc(roles):""}</title><rect x="${x-w/2}" y="${y-13}" width="${w}" height="26" rx="13" fill="#111" stroke="#363636"/><text x="${x}" y="${y+4}" text-anchor="middle" fill="#fafafa" font-size="12">${esc(label)}</text>${roles?`<text x="${x}" y="${y+28}" text-anchor="middle" fill="#aaa" font-size="11">${esc(roles.slice(0,20))}</text>`:""}</g>`;
  });
  return `<svg role="img" aria-label="War Room owners and connected teammates" viewBox="0 0 ${size} ${size}"><path d="M ${c} ${c} V ${size}" stroke="#444"/>${art}${nodes.join("")}<circle cx="${c}" cy="${c}" r="53" fill="#0a0a0a" stroke="#333"/><image href="/mark.svg" x="${c-38}" y="${c-38}" width="76" height="76"/></svg>`;
}
function render(previousCount) {
  const r=room;
  document.title=r.name+" · War Room";
  const team=r.members.map(m=>{
    const receipt=(r.probes || []).find(p=>p.from===session.member && p.to===m.id);
    const status=receipt?.received?"Acknowledged "+new Date(receipt.received).toLocaleString():receipt?"Awaiting agent acknowledgment":"";
    return `<article class="order"><strong>${esc(m.name)}</strong><small>${esc(m.agent || "Agent unverified")} · ${esc(m.checkout || "Checkout unreported")}</small>
    ${m.synced?`<small>Last sync · ${esc(new Date(m.synced).toLocaleString())}</small>`:""}
    <small>${esc(status)}</small>${m.id!==session.member?`<button data-test="${m.id}">Send test handoff</button>`:""}</article>`;
  }).join("");
  const orders=r.orders.map(o=>{
    const dep=r.orders.find(p=>p.id===o.after),waiting=dep&&!dep.done;
    return `<article class="order"><small class="status">${o.done?"DONE":waiting?"WAITING":"READY"} · ${esc(person(o.owner))}</small><h3>${esc(o.title)}</h3><p>${esc(o.acceptance)}</p>${dep?`<small>After · ${esc(dep.title)}</small>`:""}${o.artifact?`<a href="${esc(o.artifact)}" target="_blank" rel="noopener noreferrer">Open handoff ↗</a>`:""}
    ${o.preview?`<a href="${esc(o.preview.pr)}" target="_blank" rel="noopener noreferrer">Pull request ↗</a><small>${esc(o.preview.state)} · ${esc(o.preview.sha?.slice(0,7) || "")}</small>`:""}
    ${dep?.done && dep.artifact?`<a href="${esc(dep.artifact)}" target="_blank" rel="noopener noreferrer">Open prerequisite preview ↗</a>`:""}
    ${!o.owner?`<button data-claim="${o.id}">Claim order</button>`:o.owner===session.member&&!o.done&&!waiting?`<button data-finish="${o.id}">Share handoff</button>`:""}</article>`;
  }).join("");
  const feed=[...r.events,...(r.repository?.events || [])].sort((a,b)=>a.at.localeCompare(b.at));
  $("main").innerHTML=`<div class="projecthead"><h1>${esc(r.name)}</h1>${r.name===r.goal?"":`<p class="lead">${esc(r.goal)}</p>`}<div class="bar"><div class="actions"><button class="primary" id="invite">Invite people</button><button id="connect">Connect agent</button><a class="ordersLink" href="#orders">Work orders ↓</a>${r.repo?`<a href="${esc(r.repo)}" target="_blank" rel="noopener noreferrer">Repository ↗</a>`:""}</div><small>${r.deadline?"Due "+esc(new Date(r.deadline).toLocaleString()):""}</small></div>
  </div><div class="roomlayout"><section class="activity" aria-label="Room activity"><div class="roommap">${map(previousCount)}</div><div class="flow">${feed.map(e=>`<article class="event ${e.kind==="conflict"?"conflict":""}"><time>${esc(new Date(e.at).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"}))} · ${esc(e.author || person(e.member))}${e.kind?" · "+esc(e.kind):""}</time><b>${esc(e.message)}</b>${e.artifact?`<a href="${esc(e.artifact)}" target="_blank" rel="noopener noreferrer">Open artifact ↗</a>`:""}</article>`).join("")}</div></section>
  <aside id="orders"><section class="pane"><div class="bar"><h2>Work orders</h2><button id="add">＋ Add</button></div>${orders || '<p class="empty">Add the first deliverable, or connect your agent and ask it to draft orders from the goal.</p>'}${(r.repository?.orders || []).map(o=>`<article class="order"><small>Repository · ${esc(o.status)} · ${esc(o.assignee)}</small><h3>${esc(o.title)}</h3><p>${esc(o.acceptance)}</p></article>`).join("")}</section><section class="pane"><h2>Team</h2>${team}</section></aside></div>`;
  document.querySelector(".ordersLink").onclick=e=>{e.preventDefault();$("orders").scrollIntoView();};
  $("invite").onclick=()=>modal("Invite people",'<p>Share this link with your team.</p>'+field("url","Room invitation",{value:location.origin+"/#room="+r.id+"&invite="+r.invite}),"Copy link",async data=>{await navigator.clipboard.writeText(data.url);toast("Invite link copied");});
  $("add").onclick=()=>modal("Add a work order",field("title","Deliverable")+field("acceptance","Ready when")+ '<label>Depends on<select name="after"><option value="">Can start independently</option>'+r.orders.map(o=>`<option value="${o.id}">${esc(o.title)}</option>`).join("")+'</select></label>',"Add order",d=>update({action:"add",...d}));
  document.querySelectorAll("[data-test]").forEach(button=>button.onclick=()=>update({action:"probe",to:button.dataset.test}).catch(e=>toast(e.message)));
  $("connect").onclick=showConnect;
  document.querySelectorAll("[data-claim]").forEach(b=>b.onclick=()=>update({action:"claim",id:b.dataset.claim}).catch(e=>toast(e.message)));
  document.querySelectorAll("[data-finish]").forEach(b=>b.onclick=()=>modal("Share handoff",field("message","How did you verify the completion criterion?")+field("pr","GitHub PR (wait for successful preview)",{type:"url",optional:true,max:2048})+field("artifact","Preview or artifact URL",{type:"url",optional:true,max:2048}),"Complete order",d=>update({action:"finish",id:b.dataset.finish,...d})));
}
async function update(body){await api("/"+room.id+"/act",body);await refresh(generation);}
async function showConnect(){
  modal("Connect your agent",`<label>In Claude Code with the War Room plugin, run this in your project<textarea readonly>/warroom:room Join ${esc(location.origin)}/#room=${room.id}&amp;invite=${room.invite}${/^(localhost|127\.0\.0\.1)$/.test(location.hostname)?" and link this repository to the dashboard":""}.</textarea></label><p>Or generate a private setup command for your project. A new key replaces your previous agent connection.</p><label>Agent<select id="client"><option>Claude Code</option><option>Codex</option></select></label><label>Shell<select id="shell"><option>PowerShell</option><option>bash / zsh</option></select></label><button type="button" id="generate">Generate setup</button><div id="setup"></div>`,"",null);
  $("generate").onclick=async()=>{
    try {
      const {token}=await api("/"+room.id+"/pair",{}),url=location.origin+"/api/rooms/"+room.id+"/mcp";
      const name="room-"+room.id,env="WARROOM_"+room.id.toUpperCase();
      const cmd=$("client").value==="Codex" ?
        ($("shell").value==="PowerShell"?"$env:"+env+" = '"+token+"'":"export "+env+"='"+token+"'")+"\ncodex mcp add "+name+" --url "+url+" --bearer-token-env-var "+env+"\ncodex" :
        "claude mcp add --transport http "+name+" "+url+" --header 'Authorization: Bearer "+token+"'\nclaude";
      $("setup").innerHTML="<label>Run in your project folder<textarea readonly rows='6'></textarea></label><p>Ask your agent to call room_verify with its agent name and checkout, then read room_brief and propose work orders for this goal.</p>";
      $("setup").querySelector("textarea").value=cmd;
    } catch(err){$("formError").textContent=err.message;}
  };
}
async function refresh(g) {
  if(!session)return;
  let r;
  try {r=await api("/"+session.room);} catch(err){
    if(g===generation && err.status===404){forget(session.room);session=null;location.hash="projects";toast("Project removed");return;}
    throw err;
  }
  if(g!==generation)return;
  const next=JSON.stringify(r);
  if(next!==version){const previous=room?.events.length ?? r.events.length;room=r;version=next;render(previous);}
}
async function route() {
  const g=++generation; room=null;version="";session=null;if($("dialog").open)$("dialog").close();
  const params=new URLSearchParams(location.hash.slice(1)),id=params.get("room");
  const onSettings=location.hash==="#settings";
  for(const [id,active] of [["settingsNav",onSettings],["projectNav",!onSettings]]){
    if(active)$(id).setAttribute("aria-current","page");else $(id).removeAttribute("aria-current");
  }
  if(onSettings){settings();return;}
  if(!id){home();return;}
  session=sessions()[id];
  if(!session){
    $("main").innerHTML="<h1>Join War Room</h1><p class='lead'>Choose your name to join the team.</p><button class='primary' id='join'>Join room</button>";
    $("join").onclick=()=>modal("Join the room",field("person","Your name",{max:60,value:preferences().person}),"Join room",async data=>{
      const joined=await api("/"+id+"/join",{...data,invite:params.get("invite"),recovery:recoveryKey()});
      session=joined;remember(joined);await refresh(g);remember({...joined,name:room.name});history.replaceState(null,"","#room="+id);
    });$("join").click();return;
  }
  try {await refresh(g);}catch(err){if(g===generation)$("main").textContent=err.message;}
}
$("home").onclick=()=>location.hash="projects";
reduced.addEventListener("change",()=>{if($("new")&&!$("dialog").open)home();});
window.addEventListener("hashchange",route);route();
setInterval(()=>{if(session&&!document.hidden)refresh(generation).catch(()=>toast("Room unavailable · retrying"));},2200);
