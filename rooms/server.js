import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { roomApi } from "./api.js";
import { requireValue, store } from "./model.js";
import { repositoryView } from "../dist/room-repository.js";
import { handleAgent } from "../dist/room-agent.js";

const assets = {
  "/":["index.html","text/html"],"/app.js":["app.js","text/javascript"],"/style.css":["style.css","text/css"],
  "/mark.svg":["mark.svg","image/svg+xml"],
};
async function payload(req) {
  let len = 0;
  const chunks = [];
  for await (const chunk of req) {
    len += chunk.length;
    requireValue(len < 32768,"Request too large.",413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString();
}
export function roomServer(dir) {
  const db = store(dir);
  return createServer(async (req,res) => {
    const url = new URL(req.url,"http://localhost");
    const send = (data,status=200) => {
      res.writeHead(status,{"Content-Type":"application/json","Cache-Control":"no-store"});
      res.end(JSON.stringify(data));
    };
    try {
      res.setHeader("Referrer-Policy","no-referrer");
      res.setHeader("X-Content-Type-Options","nosniff");
      res.setHeader("Content-Security-Policy","default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
      if (!process.env.WARROOM_HOST || process.env.WARROOM_HOST === "127.0.0.1") {
        requireValue(/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(req.headers.host || ""),"Unknown host.",403);
      }
      if (req.method === "GET" && Object.hasOwn(assets,url.pathname)) {
        const [file,type] = assets[url.pathname];
        res.writeHead(200,{"Content-Type":type+"; charset=utf-8"});
        return res.end(readFileSync(new URL(file,import.meta.url)));
      }
      const raw=req.method==="POST" ? await payload(req) : undefined;
      const request=new Request("http://"+req.headers.host+url.pathname,{method:req.method,headers:req.headers,body:raw});
      const result=await roomApi(request,db,handleAgent,id=>repositoryView(id,dir));
      res.writeHead(result.status,Object.fromEntries(result.headers));res.end(await result.text());
    } catch (err) {
      if (!res.headersSent) send({error:err.status || !err.code ? err.message : "Room storage unavailable."},err.status || (err.code ? 500 : 400));
      else res.end();
    }
  });
}
export function launch() {
  const host = process.env.WARROOM_HOST || "127.0.0.1";
  const server = roomServer(process.env.WARROOM_DATA || join(homedir(),".warroom-projects"));
  server.listen(Number(process.env.PORT || 7421),host,()=>console.log("War Room listening at http://"+host+":"+server.address().port));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) launch();
