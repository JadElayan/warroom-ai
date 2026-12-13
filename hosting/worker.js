import {roomApi} from "../rooms/api.js";
import {hash,requireValue} from "../rooms/model.js";
import {handleAgent} from "../rooms/agent.js";

// The shared room model mutates a request-local snapshot. Compare-and-swap
// commits stop simultaneous agents in different regions overwriting each other.
export async function hostedApi(request,env,transport=fetch) {
  const fail=(message,status)=>Response.json({error:message},{status,headers:{"Cache-Control":"no-store"}});
  const path=new URL(request.url).pathname;
  const route=path.match(/^\/api\/rooms(?:\/([a-f0-9]{16}|recover)(?:\/[a-z]+)?)?$/);
  if(!route)return fail("Unknown endpoint.",404);
  if(!env.SUPABASE_URL||!env.SUPABASE_SERVICE_KEY)return fail("Room storage has not been configured.",503);
  const id=route[1],controller=request.body?.getReader(),chunks=[];
  let size=0;
  if(controller)for(;;){const {done,value}=await controller.read();if(done)break;size+=value.length;if(size>32768){await controller.cancel();return fail("Request too large.",413);}chunks.push(value);}
  const bytes=chunks.length?await new Blob(chunks).arrayBuffer():undefined;
  const clone=()=>new Request(request.url,{method:request.method,headers:request.headers,body:bytes});
  const rowsUrl=env.SUPABASE_URL.replace(/\/$/,"")+"/rest/v1/warroom_projects";
  async function rows(query,method="GET",data){
    const res=await transport(rowsUrl+query,{method,redirect:"error",headers:{
      apikey:env.SUPABASE_SERVICE_KEY,Authorization:"Bearer "+env.SUPABASE_SERVICE_KEY,
      "Content-Type":"application/json",Prefer:"return=representation",
    },body:data&&JSON.stringify(data)});
    if(!res.ok)throw Error("Room storage unavailable");
    return res.json();
  }
  try{
    for(let attempt=0;attempt<3;attempt++){
      let records=[];
      if(id==="recover"){
        const {code}=await clone().json();requireValue(typeof code==="string"&&/^[a-f0-9]{64}$/.test(code),"Invalid recovery key.");
        records=await rows("?select=id,state,revision&recovery_digests=cs.{"+hash(code)+"}");
      }else if(id) records=await rows("?select=id,state,revision&id=eq."+id);
      const snapshots=new Map(records.map(r=>[r.id,r.state]));
      let dirty,removed;
      const db={findRecovery:()=>[...snapshots.keys()],read(key){requireValue(snapshots.has(key),"Unknown room.",404);return structuredClone(snapshots.get(key));},
        save(room){dirty=room;snapshots.set(room.id,structuredClone(room));},remove(key){removed=key;}};
      const result=await roomApi(clone(),db,handleAgent);
      if(!result.ok || (!dirty&&!removed))return result;
      const rev=records[0]?.revision;
      const filter="?id=eq."+id+"&revision=eq."+rev;
      if(removed){if((await rows(filter,"DELETE")).length)return result;}
      else{
        const data={id:dirty.id,state:dirty,revision:(rev||0)+1,recovery_digests:dirty.members.map(m=>m.recovery).filter(Boolean)};
        if((await rows(rev?filter:"",rev?"PATCH":"POST",data)).length)return result;
      }
    }
    return fail("Room changed during this request. Retry.",409);
  }catch(err){return fail(err.status?err.message:"Hosted room storage unavailable.",err.status||503);}
}
export default {fetch(req,env){return new URL(req.url).pathname.startsWith("/api/") ? hostedApi(req,env) : env.ASSETS.fetch(req);}};
