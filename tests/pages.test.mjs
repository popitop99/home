import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dispatch, Problem, validateConfig, validatePlan, allocate, expand, totals, weekView, balances, monday, nextWeek, addDays, weekTimeline, offerRefs, dailyTotals, dailyVariance, initialState, prepare, stats } from "../supabase/functions/home-api/domain.mjs";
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
  async remove(row){if(this.rows.get(row.id)?.revision!==row.revision)throw new Problem("Conflicto",409);this.rows.delete(row.id);for(const [id,d] of this.drafts)if(d.gid===row.id)this.drafts.delete(id);}
  async saveDraft(d){const id=crypto.randomUUID();this.drafts.set(id,structuredClone(d));return id;}
  async getDraft(id){return structuredClone(this.drafts.get(id)||null);}
}
const u1={id:"a",name:"Ana"},u2={id:"b",name:"Luis"},u3={id:"c",name:"Otra persona"};
const now="2026-12-14";
async function setup(){const repo=new Repo(),initialDate=addDays(now,-1),c=await dispatch(repo,u1,{action:"create",name:"Casa"},initialDate),gid=c.id;
 const op=(u,action,data={},date=now)=>dispatch(repo,u,{action,gid,...data},date);
 const d=await op(u1,"preview",{config:fixtures},initialDate);assert.equal((await op(u1,"get")).state.versions.at(-1).plan.length,0);
 const a=await op(u1,"approve",{draftId:d.draftId},initialDate);assert.ok(a.state.invites.p2);const code=a.state.invites.p2;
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
 assert.equal(after.state.compensationFrom,w1);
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
 assert.equal(draft.proposal.protectedUntil,w3);assert.equal(draft.proposal.from,addDays(now,1));
 const final=await op(u1,"approve",{draftId:draft.draftId});
 const past=plan=>plan.filter(a=>a.day===0);
 assert.deepEqual(past(weekView(final.state,w1).plan),past(weekView(after.state,w1).plan));
 assert.equal(weekView(final.state,w1).plan.find(x=>x.id===requested.id).person,"p2");
 for(const w of [w2,w3])assert.equal(weekView(final.state,w).plan.find(x=>x.id===offered.id).person,"p1");
 const next=weekTimeline(final.state,w4,addDays(w4,21));
 assert.equal(next.get(w4).snap.config.members[0].share,25);
 assert.equal(weekView(final.state,w1).sections.at(-1).members[0].share,25);
 assert.equal(weekView(final.state,w2).plan.length,base.length);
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
 assert.deepEqual(proposal.baseStats.map(x=>x.daily),[[0,...Array(6).fill(10)],[0,...Array(6).fill(10)]]);
 assert.deepEqual(weekView(s,now).plan,plan);
 assert.equal(dailyVariance(proposal.base,c.members,6),0);
});
test("tareas del hogar: carga diaria razonable y cobertura completa",()=>{
 const c=validateConfig(example),a=allocate(c),days=dailyTotals(a,c.members);
 assert.equal(validatePlan(c,a).length,103);
 assert.ok(dailyVariance(a,c.members)<25000);
 assert.ok(Object.values(days).every(ds=>Math.max(...ds)-Math.min(...ds)<=40));
});

test("renombrar un miembro propaga el nombre sin modificar las tareas ni el saldo",async()=>{
 const {op,repo,gid}=await setup(),initial=await op(u1,"get");
 const plan=weekView(initial.state,now).plan;
 const a=plan.find(a=>a.person==="p1"&&a.minutes===20),b=plan.find(a=>a.person==="p2"&&a.minutes===10);
 await op(u1,"request",{slot:a.id});const r=(await op(u2,"get")).state.requests[0];
 await op(u2,"offer",{rid:r.id,give:[b.id]});
 const before=await op(u1,"get");const o=before.state.requests[0].offers[0];
 const exchanged=await op(u1,"accept",{rid:r.id,oid:o.id});
 const prior=await op(u2,"get");
 await assert.rejects(op(u2,"rename-member",{member:"p1",name:"Otro nombre",revision:prior.revision}),e=>e.status===403);
 await assert.rejects(op(u3,"rename-member",{member:"p2",name:"Otro nombre",revision:prior.revision}),e=>e.status===403);
 // Simulate an existing, older notification without actor metadata.
 const stored=repo.rows.get(gid);
 const joined=stored.state.notifications.find(n=>n.text==="Luis se ha unido al grupo.");
 delete joined.actor;delete joined.suffix;
 const renamed=await op(u2,"rename-member",{member:"p2",name:"  Leo  ",revision:prior.revision});
 const current=await op(u1,"get");
 for(const v of [...current.state.versions,...Object.values(current.state.weeks)])if(v.config.members.some(m=>m.id==="p2"))assert.equal(v.config.members.find(m=>m.id==="p2").name,"Leo");
 assert.equal(weekView(current.state,now).config.members.find(m=>m.id==="p2").name,"Leo");
 assert.deepEqual(weekView(current.state,now).plan,weekView(exchanged.state,now).plan);
 assert.deepEqual(balances(current.state,nextWeek(now)),balances(exchanged.state,nextWeek(now)));
 assert.equal(current.state.requests[0].offers[0].person,"p2");
 assert.ok(current.state.notifications.some(n=>n.text==="Leo se ha unido al grupo."));
 assert.ok(current.state.notifications.some(n=>n.text.startsWith("Leo ha propuesto un intercambio")));
 assert.equal(renamed.state.versions.at(-1).config.members[1].name,"Leo");
 await assert.rejects(op(u1,"preview",{config:fixtures,revision:prior.revision}),e=>e.status===409);
 // Names saved through the existing planning editor also update prior weeks.
 const config=structuredClone(current.state.versions.at(-1).config);config.members[1].name="Luis Fernando";
 const d=await op(u1,"preview",{config,revision:current.revision,keepBalance:true});
 const approved=await op(u1,"approve",{draftId:d.draftId});
 assert.equal(weekView(approved.state,now).config.members[1].name,"Luis Fernando");
 assert.equal(weekView(approved.state,nextWeek(now)).config.members[1].name,"Luis Fernando");
 assert.deepEqual(weekView(approved.state,now).plan.filter(a=>a.day===0),weekView(exchanged.state,now).plan.filter(a=>a.day===0));
});

test("saldo de mañana: conservar o reiniciar sin tocar el historial ni los intercambios",async()=>{
 const {op}=await setup(),tomorrow=addDays(now,1),w2=nextWeek(now);
 const current=await op(u1,"get"),base=weekView(current.state,now).plan;
 // Explicitly exchange a Monday turn for a turn in next week.
 const mondayLoad=totals(base.filter(a=>a.day===0),fixtures.members);
 const a=base.find(a=>a.day===0&&a.person==="p1"),b=base.find(a=>a.person==="p2"&&a.minutes===20);
 assert.ok(a&&b);
 await op(u1,"request",{slot:a.id,week:now});const r=(await op(u2,"get")).state.requests[0];
 await op(u2,"offer",{rid:r.id,give:[{week:w2,slot:b.id}]});
 const o=(await op(u1,"get")).state.requests[0].offers[0];
 const exchanged=await op(u1,"accept",{rid:r.id,oid:o.id});
 const expected={p1:mondayLoad.p1-20-a.minutes,p2:mondayLoad.p2-20+a.minutes};
 const todayTurns=weekView(exchanged.state,now).plan.filter(a=>a.day===0);
 assert.deepEqual(balances(exchanged.state,tomorrow),expected);
 const keep=await op(u1,"preview",{config:fixtures,keepBalance:true,revision:exchanged.revision});
 assert.equal(keep.proposal.from,tomorrow);assert.equal(keep.proposal.keepBalance,true);
 assert.deepEqual(keep.proposal.balance,expected);assert.ok(keep.proposal.plan.every(a=>a.day>=1));
 assert.equal(keep.proposal.plan.reduce((n,a)=>n+a.minutes,0),240);
 const keepLoad=totals(keep.proposal.plan,fixtures.members);
 assert.ok(Math.abs(keepLoad.p1-120+expected.p1)<=5);
 const reset=await op(u1,"preview",{config:fixtures,keepBalance:false,revision:exchanged.revision});
 assert.equal(reset.proposal.protectedUntil,w2);assert.equal(reset.proposal.from,tomorrow);
 assert.equal(reset.proposal.resetBalance,true);assert.deepEqual(reset.proposal.balance,{});
 assert.deepEqual(reset.proposal.plan,reset.proposal.base);
 assert.deepEqual(balances((await op(u1,"get")).state,tomorrow),expected); // preview cannot reset
 const approved=await op(u1,"approve",{draftId:reset.draftId});
 assert.deepEqual(weekView(approved.state,now).plan.filter(a=>a.day===0),todayTurns);
 assert.deepEqual(balances(approved.state,tomorrow),{});
 assert.equal(approved.state.versions.at(-1).resetBalance,true);
 assert.equal(approved.state.requests[0].status,"accepted");
 assert.equal(weekView(approved.state,w2).plan.find(x=>x.id===b.id).person,"p1");
 // A subsequent choice made today replaces a reset that has not occurred yet.
 const again=await op(u1,"preview",{config:fixtures,keepBalance:true,revision:approved.revision});
 assert.deepEqual(again.proposal.balance,expected);
 const reapplied=await op(u1,"approve",{draftId:again.draftId});
 assert.deepEqual(balances(reapplied.state,tomorrow),expected);
 assert.equal(reapplied.state.versions.at(-1).resetBalance,undefined);
});

test("cálculo un miércoles: las tareas anteriores y los porcentajes históricos se conservan",async()=>{
 const {op}=await setup(),wed=addDays(now,2),thu=addDays(now,3);
 const before=await op(u1,"get"),old=weekView(before.state,now);
 const oldPrefix=old.plan.filter(a=>a.day<=2),oldTotal=oldPrefix.reduce((n,a)=>n+a.minutes,0);
 const config=structuredClone(fixtures);config.members[0].share=25;config.members[1].share=75;
 config.tasks[0].minutes=30;config.tasks.pop();
 const d=await op(u1,"preview",{config,keepBalance:false},wed);
 assert.equal(d.proposal.from,thu);assert.equal(d.proposal.startDay,3);
 assert.equal(d.proposal.plan.length,8);assert.ok(d.proposal.plan.every(a=>a.day>=3&&a.minutes===30));
 assert.equal(d.proposal.afterStats[0].target_minutes,60);
 const state=(await op(u1,"approve",{draftId:d.draftId},wed)).state;
 const snap=weekView(state,now);
 assert.deepEqual(snap.plan.filter(a=>a.day<=2),oldPrefix);
 assert.deepEqual(snap.plan.filter(a=>a.day>=3),d.proposal.plan);
 assert.equal(stats(snap)[0].target_minutes,oldTotal*0.5+60);
 assert.deepEqual(balances(state,thu),{});
 const friday=addDays(now,4),sat=addDays(now,5),prefix=snap.plan.filter(a=>a.day<=4);
 const next=await op(u1,"preview",{config,keepBalance:true},friday);
 assert.deepEqual(next.proposal.balance,balances(state,sat));
 const saved=(await op(u1,"approve",{draftId:next.draftId},friday)).state;
 assert.deepEqual(weekView(saved,now).plan.filter(a=>a.day<=4),prefix);
 assert.deepEqual(balances(saved,thu),{});
 assert.deepEqual(balances(saved,sat),next.proposal.balance);
});

test("primera planificación desde mañana, incluso para una semana incompleta; caduca al cambiar de día",async()=>{
 const repo=new Repo(),wed=addDays(now,2),thu=addDays(now,3),row=await dispatch(repo,u1,{action:"create",name:"Casa"},wed);
 const op=(action,data={},date=wed)=>dispatch(repo,u1,{action,gid:row.id,...data},date);
 const d=await op("preview",{config:fixtures});
 assert.equal(d.proposal.from,thu);
 await assert.rejects(op("approve",{draftId:d.draftId},thu),e=>e.status===409);
 const a=await op("approve",{draftId:d.draftId});
 assert.equal(weekView(a.state,now).plan.length,12);
 assert.ok(weekView(a.state,now).plan.every(a=>a.day>=3));
 assert.equal(weekView(a.state,nextWeek(now)).plan.length,21);
});

test("recalcular domingo empieza el lunes; el saldo de partida no incluye tareas del lunes",async()=>{
 const {op}=await setup(),sun=addDays(now,6),mon=nextWeek(now);
 const before=await op(u1,"get"),prior=weekTimeline(before.state,now).get(now);
 const config=structuredClone(fixtures);config.members[0].share=25;config.members[1].share=75;
 const keep=await op(u1,"preview",{config,keepBalance:true},sun);
 assert.equal(keep.proposal.from,mon);assert.deepEqual(keep.proposal.balance,prior.after);
 const reset=await op(u1,"preview",{config,keepBalance:false},sun);
 const {state}=await op(u1,"approve",{draftId:reset.draftId},sun);
 assert.deepEqual(weekView(state,now).plan,prior.snap.plan);
 assert.deepEqual(balances(state,mon),{});
 assert.equal(weekView(state,mon).plan.length,21);
});

test("cualquier miembro puede eliminar el grupo solo tras confirmar, no un tercero",async()=>{
 const {op,repo,gid}=await setup(),other=await dispatch(repo,u1,{action:"create",name:"Otro grupo"},now);
 const current=await op(u2,"get"),draft=await op(u1,"preview",{config:fixtures});
 await assert.rejects(op(u3,"delete-group",{confirm:true,revision:current.revision}),e=>e.status===403);
 await assert.rejects(op(u2,"delete-group",{confirm:false,revision:current.revision}),e=>e.status===400);
 await assert.rejects(op(u2,"delete-group",{confirm:true,revision:current.revision-1}),e=>e.status===409);
 assert.ok(await repo.get(gid));
 assert.deepEqual(await op(u2,"delete-group",{confirm:true,revision:current.revision}),{deleted:true});
 assert.equal(await repo.get(gid),null);
 assert.equal(await repo.getDraft(draft.draftId),null);
 assert.ok(await repo.get(other.id));
 assert.deepEqual((await dispatch(repo,u2,{action:"list"},now)).groups,[]);
 await assert.rejects(op(u1,"get"),e=>e.status===404);
});

test("una tarea eliminada de la plantilla no borra un intercambio confirmado futuro",async()=>{
 const {op}=await setup(),tomorrow=addDays(now,1),w2=nextWeek(now);
 const current=await op(u1,"get"),base=weekView(current.state,now).plan;
 const a=base.find(a=>a.person==="p1"&&a.task==="other"&&a.day>=1),b=base.find(a=>a.person==="p2"&&a.task==="other");
 assert.ok(a&&b);
 await op(u1,"request",{slot:a.id,week:now});const r=(await op(u2,"get")).state.requests[0];
 await op(u2,"offer",{rid:r.id,give:[{week:w2,slot:b.id}]});
 const o=(await op(u1,"get")).state.requests[0].offers[0];
 await op(u1,"accept",{rid:r.id,oid:o.id});
 const config=structuredClone(fixtures);config.tasks=config.tasks.filter(t=>t.id!=="other");
 const draft=await op(u1,"preview",{config,keepBalance:false});
 assert.equal(draft.proposal.from,tomorrow);assert.equal(draft.proposal.protectedCount,2);
 const state=(await op(u1,"approve",{draftId:draft.draftId})).state;
 assert.equal(weekView(state,now).plan.find(x=>x.id===a.id).person,"p2");
 assert.equal(weekView(state,w2).plan.find(x=>x.id===b.id).person,"p1");
 assert.equal(weekView(state,w2).plan.filter(x=>x.task==="other").length,1);
 assert.equal(weekView(state,nextWeek(w2)).plan.filter(x=>x.task==="other").length,0);
});

test("restricciones diarias y específicas se combinan sin perder las manuales",()=>{
 const raw=structuredClone(fixtures);
 raw.members[0].restrictedDays=[0,3];
 raw.tasks[0].restrictions={p1:[0,1],p2:[2]};
 const c=validateConfig(raw),plan=allocate(c,[],{p1:-100,p2:100});
 assert.equal(plan.length,21);
 assert.ok(plan.every(a=>a.eligible.includes(a.person)));
 assert.ok(plan.filter(a=>[0,3].includes(a.day)).every(a=>a.person==="p2"));
 assert.ok(plan.filter(a=>a.task==="daily"&&a.day===1).every(a=>a.person==="p2"));
 assert.ok(plan.filter(a=>a.task==="daily"&&a.day===2).every(a=>a.person==="p1"));
 assert.equal(validatePlan(c,plan).length,plan.length);
 const bad=plan.map(a=>a.task==="other"&&a.day===0?{...a,person:"p1"}:a);
 assert.throws(()=>validatePlan(c,bad),/no autorizada/);
 assert.throws(()=>validateConfig({...raw,pins:{"other:0:1":"p1"}}),/Asignación fija no compatible/);
 const exported=validateConfig(JSON.parse(JSON.stringify(c)));
 assert.deepEqual(exported,c);
 const modified=structuredClone(exported);delete modified.members[0].restrictedDays;
 const next=validateConfig(modified);
 assert.deepEqual(expand(next).find(a=>a.task==="daily"&&a.day===0).eligible,["p2"]);
 assert.deepEqual(expand(next).find(a=>a.task==="other"&&a.day===0).eligible,["p1","p2"]);
 next.tasks.push({...next.tasks[0],id:"new",restrictions:{}});
 next.members[0].restrictedDays=[5];
 assert.deepEqual(expand(next).find(a=>a.task==="new"&&a.day===5).eligible,["p2"]);
});

test("rechaza configuraciones inviables, días incorrectos y miembros desconocidos",()=>{
 const raw=structuredClone(fixtures);
 raw.members[0].restrictedDays=[0];raw.tasks[0].restrictions={p2:[0]};
 assert.throws(()=>validateConfig(raw),/ningún miembro disponible.*Diaria.*Lunes/);
 raw.tasks[0].restrictions={ghost:[0]};
 assert.throws(()=>validateConfig(raw),/Miembro desconocido/);
 raw.tasks[0].restrictions={p1:[7]};
 assert.throws(()=>validateConfig(raw),/Días de restricción no válidos/);
 raw.tasks[0].restrictions={p1:[1]};
 raw.members[0].restrictedDays=["1"];
 assert.throws(()=>validateConfig(raw),/Días de restricción no válidos/);
});

test("reparto restringido comienza mañana, también en futuras compensaciones e intercambios",async()=>{
 const {op}=await setup(),original=(await op(u1,"get")).state;
 const raw=structuredClone(fixtures);
 raw.members[0].restrictedDays=[0,1];
 raw.tasks[0].restrictions={p2:[2]};
 const d=await op(u1,"preview",{config:raw,keepBalance:true});
 const state=(await op(u1,"approve",{draftId:d.draftId})).state;
 assert.deepEqual(weekView(state,now).plan.filter(a=>a.day===0),weekView(original,now).plan.filter(a=>a.day===0));
 for(const w of [now,nextWeek(now),addDays(now,14)]){
  const plan=weekView(state,w).plan.filter(a=>w!==now||a.day>=1);
  assert.ok(plan.every(a=>a.eligible.includes(a.person)));
  assert.ok(plan.filter(a=>[0,1].includes(a.day)).every(a=>a.person==="p2"));
  assert.ok(plan.filter(a=>a.day===2&&a.task==="daily").every(a=>a.person==="p1"));
 }
 const w=nextWeek(now),blocked=weekView(state,w).plan.find(a=>a.day===1);
 await assert.rejects(op(u2,"request",{week:w,slot:blocked.id}),/Ningún otro miembro/);
});

test("una restricción incompatible con un intercambio confirmado se rechaza antes de aprobar",async()=>{
 const {op}=await setup(),w=nextWeek(now),base=weekView((await op(u1,"get")).state,w).plan;
 const a=base.find(a=>a.person==="p1"),b=base.find(a=>a.person==="p2");
 await op(u1,"request",{week:w,slot:a.id});const r=(await op(u2,"get")).state.requests[0];
 await op(u2,"offer",{rid:r.id,give:[{week:w,slot:b.id}]});
 const o=(await op(u1,"get")).state.requests[0].offers[0];
 await op(u1,"accept",{rid:r.id,oid:o.id});
 const raw=structuredClone(fixtures);raw.members[1].restrictedDays=[a.day];
 await assert.rejects(op(u1,"preview",{config:raw}),/intercambio confirmado/);
});
