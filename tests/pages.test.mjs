import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dispatch, Problem, validateConfig, validatePlan, allocate, expand, totals, weekView, balances, monday, nextWeek } from "../supabase/functions/home-api/domain.mjs";
const example=JSON.parse(await readFile(new URL("../docs/example.json",import.meta.url),"utf8"));
const fixtures={name:"Casa",members:[{id:"p1",name:"Ana",share:50,admin:true},{id:"p2",name:"Luis",share:50,admin:false}],tasks:[
  {id:"daily",name:"Diaria",minutes:10,frequency:"daily",times:2,eligible:["p1","p2"]},
  {id:"other",name:"Otra",minutes:20,frequency:"daily",times:1,eligible:["p1","p2"]}
]};
class Repo{
  constructor(){this.rows=new Map();this.drafts=new Map();}
  async list(uid){return structuredClone([...this.rows.values()].filter(r=>Object.values(r.state.links).includes(uid)));}
  async get(id){return structuredClone(this.rows.get(id)||null);}
  async findInvite(code){return structuredClone([...this.rows.values()].find(r=>Object.values(r.state.invites).includes(code))||null);}
  async insert(state){const r={id:crypto.randomUUID(),revision:0,state};this.rows.set(r.id,structuredClone(r));return structuredClone(r);}
  async update(row,state){if(this.rows.get(row.id).revision!==row.revision)throw new Problem("Conflicto",409);const r={id:row.id,revision:row.revision+1,state};this.rows.set(r.id,structuredClone(r));return structuredClone(r);}
  async saveDraft(d){const id=crypto.randomUUID();this.drafts.set(id,structuredClone(d));return id;}
  async getDraft(id){return structuredClone(this.drafts.get(id)||null);}
}
const u1={id:"a",name:"Ana"},u2={id:"b",name:"Luis"},u3={id:"c",name:"Otra persona"};
const now="2026-12-14";
async function setup(){const repo=new Repo(),c=await dispatch(repo,u1,{action:"create",name:"Casa"},now),gid=c.id;
 const op=(u,action,data={})=>dispatch(repo,u,{action,gid,...data},now);
 const d=await op(u1,"preview",{config:fixtures});assert.equal((await op(u1,"get")).state.versions.at(-1).plan.length,0);
 const a=await op(u1,"approve",{draftId:d.draftId});assert.ok(a.state.invites.p2);const code=a.state.invites.p2;
 await op(u2,"join",{code});return {repo,gid,op,code};}
test("103 turnos, cobertura completa, elegibilidad y equilibrio de cinco minutos",()=>{const c=validateConfig(example),a=allocate(c);assert.equal(a.length,103);assert.equal(new Set(a.map(x=>x.id)).size,expand(c).length);assert.ok(a.every(x=>x.eligible.includes(x.person)));const ts=Object.values(totals(a,c.members));assert.equal(ts.reduce((s,n)=>s+n,0),1390);assert.ok(Math.max(...ts)-Math.min(...ts)<=5);assert.equal(validatePlan(c,a).length,a.length);assert.throws(()=>validatePlan(c,a.slice(1)));});
test("roles, privacidad, invitación de un solo uso, aprobación y cambios semanales",async()=>{const {op,code}=await setup();
 await assert.rejects(op(u3,"get"),e=>e.status===403);
 await assert.rejects(op(u3,"join",{code}));
 await assert.rejects(op(u2,"preview",{config:fixtures}),e=>e.status===403);
 const a=await op(u1,"get"),b=await op(u2,"get");assert.deepEqual(b.state.invites,{});assert.deepEqual(b.state.links,{p1:true,p2:true});
 const base=weekView(a.state,monday(now)).plan;
 const x=base.find(a=>a.person==="p1"&&a.minutes===20),y=base.find(a=>a.person==="p2"&&a.minutes===10);assert.ok(x&&y);
 await op(u1,"request",{slot:x.id});const request=(await op(u2,"get")).state.requests[0];assert.equal((await op(u2,"get")).state.notifications.filter(n=>!n.read).length,1);
 await op(u2,"offer",{rid:request.id,give:[y.id]});const offer=(await op(u1,"get")).state.requests[0].offers[0];
 await assert.rejects(op(u2,"accept",{rid:request.id,oid:offer.id}),e=>e.status===403);
 const after=await op(u1,"accept",{rid:request.id,oid:offer.id});assert.deepEqual(balances(after.state,nextWeek(now)),{p1:-10,p2:10});assert.deepEqual(weekView(after.state,nextWeek(now)).plan,base);
 const d=await op(u1,"preview",{config:fixtures});const p=await op(u1,"approve",{draftId:d.draftId});
 assert.ok(Math.abs(balances(p.state,nextWeek(nextWeek(now))).p1??0)<=5);
 assert.deepEqual(weekView(p.state,nextWeek(nextWeek(now))).plan,p.state.versions.at(-1).plan);
});
test("rechaza borradores antiguos y no permite eliminar cuentas vinculadas",async()=>{const {op}=await setup();const d=await op(u1,"preview",{config:fixtures});await op(u2,"read-notices");await assert.rejects(op(u1,"approve",{draftId:d.draftId}),e=>e.status===409);const invalid=structuredClone(fixtures);invalid.members=[{...invalid.members[0],share:100}];invalid.tasks.forEach(t=>t.eligible=["p1"]);await assert.rejects(op(u1,"preview",{config:invalid}));});
test("asignaciones fijas y importación validada",()=>{const c=validateConfig({...fixtures,pins:{"daily:0:1":"p2"}}),a=allocate(c);assert.equal(a.find(a=>a.id==="daily:0:1").person,"p2");const broken=a.map(x=>x.id==="daily:0:1"?{...x,person:"p1"}:x);assert.throws(()=>validatePlan(c,broken));});
