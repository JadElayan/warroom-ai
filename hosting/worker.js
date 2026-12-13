import {roomApi} from "../rooms/api.js";
import {hash,requireValue} from "../rooms/model.js";
import {handleAgent} from "../rooms/agent.js";

// Hosted room API, shared by the Vercel function (api/rooms.js) and the
// Cloudflare Worker (default export below). Projects live in Supabase and are
// reached through secret-gated RPCs, so the host needs only the public
// publishable key plus WARROOM_HOST_SECRET, never the service-role key.
//
// The shared room model mutates a request-local snapshot. Compare-and-swap
// commits stop simultaneous agents in different regions overwriting each other.
export async function hostedApi(request,env,transport=fetch) {
  const fail=(message,status)=>Response.json({error:message},{status,headers:{"Cache-Control":"no-store"}});
  const path=new URL(request.url).pathname;
  const route=path.match(/^\/api\/rooms(?:\/([a-f0-9]{16}|recover)(?:\/[a-z]+)?)?$/);
  if(!route)return fail("Unknown endpoint.",404);
  if(!env.SUPABASE_URL||!env.SUPABASE_KEY||!env.WARROOM_HOST_SECRET)return fail("Room storage has not been configured.",503);
  const id=route[1],controller=request.body?.getReader(),chunks=[];
  let size=0;
  if(controller)for(;;){const {done,value}=await controller.read();if(done)break;size+=value.length;if(size>32768){await controller.cancel();return fail("Request too large.",413);}chunks.push(value);}
  const bytes=chunks.length?await new Blob(chunks).arrayBuffer():undefined;
  const clone=()=>new Request(request.url,{method:request.method,headers:request.headers,body:bytes});
  const base=env.SUPABASE_URL.replace(/\/$/,"")+"/rest/v1/rpc/";
  async function rpc(name,args){
    const res=await transport(base+name,{method:"POST",redirect:"error",headers:{
      apikey:env.SUPABASE_KEY,"Content-Type":"application/json",
    },body:JSON.stringify({p_secret:env.WARROOM_HOST_SECRET,...args})});
    if(!res.ok)throw Error("Room storage unavailable");
    return res.json();
  }
  try{
    for(let attempt=0;attempt<3;attempt++){
      let records=[];
      if(id==="recover"){
        const {code}=await clone().json();requireValue(typeof code==="string"&&/^[a-f0-9]{64}$/.test(code),"Invalid recovery key.");
        records=await rpc("warroom_project_recover",{p_digest:hash(code)});
      }else if(id) records=await rpc("warroom_project_get",{p_id:id});
      const snapshots=new Map(records.map(r=>[r.id,r.state]));
      let dirty,removed;
      const db={findRecovery:()=>[...snapshots.keys()],read(key){requireValue(snapshots.has(key),"Unknown room.",404);return structuredClone(snapshots.get(key));},
        save(room){dirty=room;snapshots.set(room.id,structuredClone(room));},remove(key){removed=key;}};
      const result=await roomApi(clone(),db,handleAgent);
      if(!result.ok || (!dirty&&!removed))return result;
      const rev=records.find(r=>r.id===(removed||dirty.id))?.revision||0;
      if(removed){if(await rpc("warroom_project_delete",{p_id:removed,p_revision:rev}))return result;}
      else if(await rpc("warroom_project_save",{p_id:dirty.id,p_state:dirty,p_revision:rev,
        p_digests:dirty.members.map(m=>m.recovery).filter(Boolean)}))return result;
    }
    return fail("Room changed during this request. Retry.",409);
  }catch(err){return fail(err.status?err.message:"Hosted room storage unavailable.",err.status||503);}
}
export default {fetch(req,env){return new URL(req.url).pathname.startsWith("/api/") ? hostedApi(req,env) : env.ASSETS.fetch(req);}};
