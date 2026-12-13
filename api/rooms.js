// Vercel function for the hosted War Room. vercel.json rewrites every
// /api/rooms/* path here; the original path is kept in request.url.
import {hostedApi} from "../hosting/worker.js";

async function handle(request) {
  const url=new URL(request.url);
  const original=url.searchParams.get("path");
  if(url.pathname==="/api/rooms" && original){
    url.pathname="/api/rooms/"+original;url.search="";
    const body=request.method==="GET"?undefined:await request.arrayBuffer();
    request=new Request(url,{method:request.method,headers:request.headers,body});
  }
  return hostedApi(request,process.env);
}
export const GET=handle, POST=handle;
