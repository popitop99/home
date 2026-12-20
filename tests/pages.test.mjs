import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dispatch, Problem, validateConfig, validatePlan, allocate, expand, totals, weekView, balances, monday, nextWeek, addDays, weekTimeline, offerRefs, dailyTotals, dailyVariance, initialState, prepare } from "../supabase/functions/home-api/domain.mjs";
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
 const after=await op(u1,"accept",{rid:request.id,oid:offer.id});assert.deepEqual(balances(after.state,nextWeek(now)),{p1:-10,p2:10});assert.notDeepEqual(weekView(after.state,nextWeek(now)).plan,base);assert.deepEqual(balances(after.state,addDays(now,14)),{});assert.deepEqual(after.state.versions.at(-1).plan,base);
 const d=await op(u1,"preview",{config:fixtures});const p=await op(u1,"approve",{draftId:d.draftId});
 assert.ok(Math.abs(balances(p.state,nextWeek(nextWeek(now))).p1??0)<=5);
 assert.deepEqual(weekView(p.state,nextWeek(nextWeek(now))).plan,p.state.versions.at(-1).plan);
});
test("rechaza borradores antiguos y no permite eliminar cuentas vinculadas",async()=>{const {op}=await setup();const d=await op(u1,"preview",{config:fixtures});await op(u2,"read-notices");await assert.rejects(op(u1,"approve",{draftId:d.draftId}),e=>e.status===409);const invalid=structuredClone(fixtures);invalid.members=[{...invalid.members[0],share:100}];invalid.tasks.forEach(t=>t.eligible=["p1"]);await assert.rejects(op(u1,"preview",{config:invalid}));});
test("asignaciones fijas y importación validada",()=>{const c=validateConfig({...fixtures,pins:{"daily:0:1":"p2"}}),a=allocate(c);assert.equal(a.find(a=>a.id==="daily:0:1").person,"p2");const broken=a.map(x=>x.id==="daily:0:1"?{...x,person:"p1"}:x);assert.throws(()=>validatePlan(c,broken));});

test("intercambio de turnos en tres semanas y compensación acumulada posterior",async()=>{
 const {op}=await setup(),w1=now,w2=addDays(now,7),w3=addDays(now,14),w4=addDays(now,21);
 const before=await op(u1,"get"),base=weekView(before.state,w1).plan;
 const requested=base.find(a=>a.person==="p1"&&a.minutes===10);
 const offered=base.find(a=>a.person==="p2"&&a.minutes===20);
 assert.ok(requested&&offered);
 await op(u1,"request",{week:w1,slot:requested.id});
 const r=(await op(u2,"get")).state.requests[0];
 const give=[{week:w2,slot:offered.id},{week:w3,slot:offered.id}];
 await assert.rejects(op(u2,"offer",{rid:r.id,give:[give[0],give[0]]}));
 await assert.rejects(op(u2,"offer",{rid:r.id,give:[{week:addDays(now,-7),slot:offered.id}]}));
 await assert.rejects(op(u2,"offer",{rid:r.id,give:[{week:w2,slot:requested.id}]}));
 await assert.rejects(op(u2,"offer",{rid:r.id,give:[{week:addDays(now,91),slot:offered.id}]}));
 await op(u2,"offer",{rid:r.id,give});
 const o=(await op(u1,"get")).state.requests[0].offers[0];
 assert.deepEqual(offerRefs(o.give,w1),give);
 const after=await op(u1,"accept",{rid:r.id,oid:o.id});
 assert.equal(after.state.compensationFrom,w4);
 for(const w of [w1,w2,w3]){const snap=weekView(after.state,w);assert.equal(snap.locked,true);assert.equal(validatePlan(snap.config,snap.plan).length,base.length);}
 assert.equal(weekView(after.state,w1).plan.find(x=>x.id===requested.id).person,"p2");
 for(const w of [w2,w3])assert.equal(weekView(after.state,w).plan.find(x=>x.id===offered.id).person,"p1");
 assert.deepEqual(balances(after.state,w4),{p1:30,p2:-30});
 const timeline=weekTimeline(after.state,w4,addDays(w4,14));
 assert.deepEqual(timeline.get(w4).after,{});
 assert.deepEqual(timeline.get(addDays(w4,7)).snap.plan,base);
 // Shares may be changed after an exchange; pending agreed turns are protected.
 const config=structuredClone(fixtures);config.members[0].share=25;config.members[1].share=75;
 const draft=await op(u1,"preview",{config});
 assert.equal(draft.proposal.protectedUntil,w3);assert.equal(draft.proposal.from,w4);
 const final=await op(u1,"approve",{draftId:draft.draftId});
 for(const w of [w1,w2,w3])assert.deepEqual(weekView(final.state,w),weekView(after.state,w));
 const next=weekTimeline(final.state,w4,addDays(w4,21));
 assert.equal(next.get(w4).snap.config.members[0].share,25);
 assert.deepEqual(next.get(w4).before,{p1:30,p2:-30});
 assert.deepEqual(next.get(w4).after,{});
});
test("semanas anteriores y nuevas fechas: una solicitud futura no cambia la semana actual",async()=>{
 const {op}=await setup(),w=addDays(now,7),base=(await op(u1,"get")).state.versions.at(-1).plan;
 const a=base.find(a=>a.person==="p1"),b=base.find(a=>a.person==="p2");
 await assert.rejects(op(u1,"request",{week:addDays(now,-7),slot:a.id}));
 await assert.rejects(op(u1,"request",{week:addDays(now,1),slot:a.id}));
 await op(u1,"request",{week:w,slot:a.id});
 const r=(await op(u2,"get")).state.requests[0];await op(u2,"offer",{rid:r.id,give:[{week:w,slot:b.id}]});
 const o=(await op(u1,"get")).state.requests[0].offers[0],after=await op(u1,"accept",{rid:r.id,oid:o.id});
 assert.deepEqual(weekView(after.state,now).plan,base);
});

test("uniformidad diaria sin perder minutos semanales",()=>{
 const c=validateConfig({...fixtures,tasks:[fixtures.tasks[0]]});
 const uneven=expand(c).map(a=>({...a,person:a.day<3?"p1":a.day<6?"p2":a.turn===1?"p1":"p2"}));
 assert.deepEqual(totals(uneven,c.members),{p1:70,p2:70});
 const plan=allocate(c,uneven);assert.deepEqual(totals(plan,c.members),{p1:70,p2:70});
 assert.deepEqual(dailyTotals(plan,c.members),{p1:Array(7).fill(10),p2:Array(7).fill(10)});
 assert.equal(dailyVariance(plan,c.members),0);
 assert.deepEqual(allocate(c,uneven),plan);
});
test("uniformidad con porcentajes distintos, tareas fijas y restricciones",()=>{
 const c=validateConfig({...fixtures,members:[{...fixtures.members[0],share:25},{...fixtures.members[1],share:75}],tasks:[
 {id:"fixed",name:"Fija",minutes:10,frequency:"daily",times:1,eligible:["p1"]},
 {id:"flex",name:"Flexible",minutes:10,frequency:"daily",times:3,eligible:["p1","p2"]}],pins:{"flex:0:1":"p2"}});
 const plan=allocate(c);assert.equal(validatePlan(c,plan).length,28);
 assert.deepEqual(dailyTotals(plan,c.members),{p1:Array(7).fill(10),p2:Array(7).fill(30)});
 const compensated=allocate(c,plan,{p1:-70,p2:70});
 assert.deepEqual(dailyTotals(compensated,c.members),{p1:Array(7).fill(20),p2:Array(7).fill(20)});
 assert.equal(compensated.find(a=>a.id==="flex:0:1").person,"p2");
});
test("el algoritmo nuevo no reescribe las semanas aprobadas con el algoritmo anterior",()=>{
 const c=validateConfig({...fixtures,tasks:[fixtures.tasks[0]]});
 const plan=expand(c).map(a=>({...a,person:a.day<3?"p1":a.day<6?"p2":a.turn===1?"p1":"p2"}));
 const s=initialState(c.name,u1,now);s.versions=[{from:now,config:c,plan}];s.compensationFrom=nextWeek(now);
 assert.deepEqual(weekView(s,nextWeek(now)).plan,plan);
 const proposal=prepare(s,"p1",c,false,now);assert.equal(proposal.dailyBalance,true);
 assert.deepEqual(proposal.baseStats.map(x=>x.daily),[Array(7).fill(10),Array(7).fill(10)]);
 assert.deepEqual(weekView(s,now).plan,plan);
 assert.equal(dailyVariance(proposal.plan,c.members),0);
});
test("tareas del hogar: carga diaria razonable y cobertura completa",()=>{
 const c=validateConfig(example),a=allocate(c),days=dailyTotals(a,c.members);
 assert.equal(validatePlan(c,a).length,103);
 assert.ok(dailyVariance(a,c.members)<25000);
 assert.ok(Object.values(days).every(ds=>Math.max(...ds)-Math.min(...ds)<=40));
});
