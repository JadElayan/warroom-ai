import {create,joinRoom,identify,view,requireValue,pair,act,editProject,recover,protect,agentSync} from "./model.js";
import {checkPreview} from "./previews.js";
export async function roomApi(req,db,agentHandler,repository=()=>null) {
  const json=(data,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
  try {
    const url=new URL(req.url);
    if(req.headers.get("origin"))requireValue(new URL(req.headers.get("origin")).host===url.host,"Different origin.",403);
    const match=url.pathname.match(/^\/api\/rooms(?:\/([0-9a-f]{16}|recover)(?:\/(join|pair|act|mcp|summary|edit|delete|protect|verify))?)?$/);
    requireValue(match,"Unknown endpoint.",404);
    const [,id,action]=match, token=req.headers.get("authorization")?.match(/^Bearer ([a-f0-9]+)$/)?.[1] || "";
    const post=req.method==="POST";
    if(post)requireValue(req.headers.get("content-type")?.startsWith("application/json"),"Expected JSON.",415);
    if(action==="mcp"){
      requireValue(post,"Use POST.",405);
      const room=db.read(id);
      identify(room,token,true);
      if(room.orders.some(o=>o.preview&&!o.done))await checkPreview(db,room);
      return agentHandler(req,db,id,token,()=>repository(id));
    }
    const body=post?await req.json():{};
    requireValue(body && typeof body==="object","Invalid request.");
    if(id==="recover" && post)return json(recover(db,body.code));
    if(!id && post){const {room,session}=create(body);db.save(room);return json(session,201);}
    let room=db.read(id);
    if(action==="join" && post){const session=joinRoom(room,body);db.save(room);return json(session);}
    let member=identify(room,token);
    const canManage=room.members[0].id===member.id;
    if(action==="summary" && req.method==="GET"){
      const {name,goal,repo,deadline}=room;return json({name,goal,repo,deadline,canManage});
    }
    if(!action && req.method==="GET"){
      await checkPreview(db,room);room=db.read(id);member=identify(room,token);
      if(req.headers.get("x-warroom-client")==="plugin"){
        agentSync(room,member,req.headers.get("x-warroom-agent"),decodeURIComponent(req.headers.get("x-warroom-checkout")||""),null);db.save(room);
      }
      return json({...view(room),repository:repository(id),invite:room.invite});
    }
    requireValue(post,"Use POST.",405);
    if(action==="edit" || action==="delete"){
      requireValue(canManage,"Only the project creator can change project settings.",403);
      if(action==="delete"){requireValue(body.confirmName===room.name,"Enter the current project name to delete it.",409);db.remove(id);return json({ok:true});}
      editProject(room,member,body);
    } else if(action==="pair"){const secret=pair(member);db.save(room);return json({token:secret});}
    else if(action==="protect")protect(room,member,body.code);
    else if(action==="verify")agentSync(room,member,body.agent,body.checkout,body.ack);
    else if(action==="act")act(room,member,body);
    else requireValue(false,"Unknown action.",404);
    db.save(room);return json({ok:true});
  } catch(err){return json({error:err.code?"Room storage unavailable.":err.message},err.status || (err.code?500:400));}
}
