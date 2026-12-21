import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { today, addDays, monday, initialState, validateConfig, allocate, dispatch, weekView } from "../../docs/domain.mjs";

const root=new URL("../out/staged/",import.meta.url);
const fixture=JSON.parse(await readFile(new URL("example.json",root),"utf8"));
const current=today(), nextMonday=addDays(monday(current),7);
const person={id:"account-1",name:"Persona 1"};
const config=validateConfig(fixture);
const state=initialState(config.name,person,current);
state.links=Object.fromEntries(config.members.map((m,i)=>[m.id,"account-"+(i+1)]));
state.versions=[{from:monday(current),config,plan:allocate(config),dailyBalance:true}];
const gid="example", fullRow={id:gid,revision:0,state};
let row=structuredClone(fullRow),draft;
const repo={
  async get(id){return id===gid?structuredClone(row):null;},
  async list(){return [structuredClone(row)];},
  async saveDraft(d){draft=structuredClone(d);return "draft";},
  async getDraft(){return structuredClone(draft);},
  async update(old,newState){assert.equal(old.revision,row.revision);row={...row,state:newState,revision:row.revision+1};return structuredClone(row);}
};
test("packaged domain respects the web restrictions and current/future compensation",async()=>{
 const raw=structuredClone(fixture);
 raw.members[0].restrictedDays=[1];
 raw.tasks.find(t=>t.eligible.includes("p2")&&t.eligible.length>1).restrictions={p2:[4]};
 const d=await dispatch(repo,person,{action:"preview",gid,revision:row.revision,config:raw,keepBalance:true},current);
 await dispatch(repo,person,{action:"approve",gid,draftId:d.draftId},current);
 const mobile=await import(new URL("domain.mjs",root));
 for(let n=0;n<4;n++){
  const w=addDays(nextMonday,n*7),expected=weekView(row.state,w).plan,actual=mobile.weekView(row.state,w).plan;
  assert.deepEqual(actual,expected);
  assert.equal(actual.filter(a=>a.person==="p1"&&a.day===1).length,0);
  assert.equal(actual.filter(a=>a.person==="p2"&&a.day===4&&a.task===raw.tasks.find(t=>t.restrictions).id).length,0);
 }
});
test("calendar refresh fetches the latest approved state while preserving displayed week and member filter",async()=>{
 const listeners={},app={innerHTML:"",setAttribute(){},removeAttribute(){}};
 globalThis.document={querySelector:s=>s==="#app"?app:null,addEventListener:(e,fn)=>listeners[e]=fn,hidden:false};
 globalThis.window={supabase:{createClient:()=>({auth:{getSession:async()=>({data:{session:{user:person,access_token:"test"}}})}})},addEventListener(){},scrollTo(){}};
 globalThis.localStorage={getItem:()=>gid,setItem(){}};
 const interval=globalThis.setInterval;globalThis.setInterval=()=>0;
 const oldFetch=globalThis.fetch;let requests=0,latestRow=structuredClone(fullRow);
 globalThis.fetch=async(_,options)=>{
  const body=JSON.parse(options.body);
  if(body.action==="list")return {ok:true,json:async()=>({groups:[{id:gid,name:config.name}]})};
  assert.equal(body.action,"get");requests++;
  return {ok:true,json:async()=>({...structuredClone(latestRow),member:"p1"})};
 };
 async function waitFor(fn){for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,5));}assert.fail("Timed out waiting for calendar");}
 function click(dataset){listeners.click({target:{closest:()=>({dataset})}});}
 try{
  await import(new URL("mobile.mjs",root));
  await waitFor(()=>app.innerHTML.includes('data-action="refresh"'));
  click({action:"next"});click({action:"mode",mode:"week"});click({action:"filter",filter:"p1"});
  assert.ok(app.innerHTML.includes("data-date="+JSON.stringify(addDays(current,7))));
  const before=app.innerHTML;
  latestRow=structuredClone(row);
  click({action:"refresh"});await waitFor(()=>app.innerHTML.includes("Calendario actualizado."));
  assert.ok(requests>=2);
  assert.ok(app.innerHTML.includes("data-date="+JSON.stringify(addDays(current,7))));
  assert.ok(app.innerHTML.includes('class="active" data-action="filter" data-filter="p1"'));
  assert.notEqual(before,app.innerHTML);
  const tuesday=app.innerHTML.match(/<button data-action="day" data-date="[^"]+"[^>]* aria-label="martes[^"]*">([\s\S]*?)<\/button>/);
  assert.ok(tuesday?.[1].includes("<small>0′</small>"),"Tuesday must contain zero minutes");
 }finally{globalThis.fetch=oldFetch;globalThis.setInterval=interval;}
});
