/** Shared trusted server logic. The offline demo imports an identical copy. */
export const DAYS=["Lunes","Martes","Miércoles","Jueves","Viernes","Sábado","Domingo"];
const clone=x=>structuredClone(x);
export class Problem extends Error {constructor(message,status=400){super(message);this.status=status;}}
const fail=(msg,status)=>{throw new Problem(msg,status);};
const ensure=(test,msg,status)=>{if(!test)fail(msg,status);};
const record=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const own=(o,k)=>Object.hasOwn(o,k);
const dict=entries=>Object.fromEntries(entries);
const unique=a=>[...new Set(a)];
const id=()=>crypto.randomUUID();
export function today(){const fmt=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Madrid",year:"numeric",month:"2-digit",day:"2-digit"});const parts=Object.fromEntries(fmt.formatToParts(new Date()).map(x=>[x.type,x.value]));return parts.year+"-"+parts.month+"-"+parts.day;}
export function addDays(week,n){const d=new Date(week+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);}
export function monday(value=today()){const d=new Date(value+"T12:00:00Z");return addDays(value,-((d.getUTCDay()+6)%7));}
export const nextWeek=(value=today())=>addDays(monday(value),7);
export const latest=s=>s.versions.at(-1).config;
export const names=c=>dict(c.members.map(m=>[m.id,m.name]));
export const isAdmin=(s,p)=>p===s.owner||latest(s).members.some(m=>m.id===p&&m.admin);
const memberOf=(s,u)=>Object.keys(s.links).find(p=>s.links[p]===u);
function clean(x,label,max=100){ensure(typeof x==="string"&&x.trim().length>0&&x.trim().length<=max,label+": escribe un valor válido.");return x.trim();}
function ident(x){ensure(typeof x==="string"&&/^[A-Za-z0-9_-]{1,60}$/.test(x)&&!["__proto__","constructor","prototype"].includes(x),"Identificador no válido.");return x;}
function numeric(x,lo,hi,label,integer=false){ensure((typeof x==="number"||typeof x==="string"&&x.trim()!=="")&&Number.isFinite(Number(x)),label+": número no válido.");let v=Number(x);ensure(v>=lo&&v<=hi&&(!integer||Number.isInteger(v)),label+": valor fuera de rango.");return v;}
// Store global and task-specific restrictions independently. Their union is
// the effective prohibition; removing a global day never erases a manual one.
export function restrictionSource(member,task,day){
  if(member?.restrictedDays?.includes(day))return "daily";
  if(member&&task?.restrictions&&own(task.restrictions,member.id)&&task.restrictions[member.id].includes(day))return "task";
  return null;
}
export function eligibleForDay(config,task,day){
  return task.eligible.filter(p=>!restrictionSource(config.members.find(m=>m.id===p),task,day));
}
export function expand(config){return config.tasks.flatMap(t=>t.days.flatMap(day=>Array.from({length:t.times},(_,i)=>({id:t.id+":"+day+":"+(i+1),task:t.id,name:t.name,day,turn:i+1,turns:t.times,minutes:t.minutes,eligible:eligibleForDay(config,t,day)}))));}
function restrictedDays(raw,label){
  ensure(Array.isArray(raw)&&raw.length<=7&&raw.every(d=>Number.isInteger(d)&&d>=0&&d<=6),"Días de restricción no válidos: "+label+".");
  return unique(raw).sort((a,b)=>a-b);
}
function taskRestrictions(raw,mids,name){
  ensure(record(raw),"Restricciones no válidas: "+name+".");
  const entries=Object.entries(raw).map(([p,days])=>{
    ensure(mids.includes(p),"Miembro desconocido en restricciones de "+name+".");
    return [p,restrictedDays(days,name)];
  });
  return dict(entries.filter(([,days])=>days.length));
}
export function validateConfig(raw){
  ensure(record(raw),"El JSON debe ser un objeto.");
  ensure(Array.isArray(raw.members)&&raw.members.length>=1&&raw.members.length<=24,"Entre 1 y 24 miembros.");
  ensure(Array.isArray(raw.tasks)&&raw.tasks.length<=100,"Como máximo 100 tareas.");
  const members=raw.members.map(m=>{ensure(record(m),"Miembro no válido.");const share=numeric(m.share,0,100,"Porcentaje");ensure(Math.abs(share*100-Math.round(share*100))<1e-6,"Usa hasta dos decimales en el porcentaje.");const days=restrictedDays(m.restrictedDays??[],m.name);return {id:ident(m.id),name:clean(m.name,"Nombre",60),share,admin:m.admin===true,...(days.length?{restrictedDays:days}:{})};});
  const mids=members.map(m=>m.id);
  ensure(unique(mids).length===mids.length,"Identificadores de miembros repetidos.");
  ensure(Math.abs(members.reduce((s,m)=>s+m.share,0)-100)<1e-5,"Los porcentajes deben sumar 100 %.");
  const tasks=raw.tasks.map(t=>{
    ensure(record(t),"Tarea no válida.");
    const name=clean(t.name,"Nombre de la tarea");
    ensure(["daily","weekly"].includes(t.frequency),"Frecuencia no válida.");
    ensure(Array.isArray(t.eligible)&&t.eligible.length>0&&t.eligible.every(p=>mids.includes(p)),"Selecciona las personas autorizadas de "+name+".");
    let days,times;
    if(t.frequency==="daily"){days=[0,1,2,3,4,5,6];times=numeric(t.times??1,1,6,"Veces al día",true);}
    else{ensure(Array.isArray(t.days)&&t.days.length>0&&t.days.length<=7,"Marca los días de "+name+".");days=unique(t.days.map(d=>numeric(d,0,6,"Día",true))).sort((a,b)=>a-b);times=1;}
    const restrictions=taskRestrictions(t.restrictions??{},mids,name);
    return {id:ident(t.id),name,minutes:numeric(t.minutes,1,1440,"Minutos",true),frequency:t.frequency,times,days,eligible:unique(t.eligible),...(Object.keys(restrictions).length?{restrictions}:{})};
  });
  ensure(unique(tasks.map(t=>t.id)).length===tasks.length,"Identificadores de tareas repetidos.");
  const c={name:clean(raw.name,"Nombre del grupo"),members,tasks,pins:{}};
  const slots=expand(c);ensure(slots.length<=500,"Como máximo 500 turnos por semana.");
  const impossible=slots.find(a=>!a.eligible.length);
  ensure(!impossible,"No queda ningún miembro disponible para «"+impossible?.name+"» el "+DAYS[impossible?.day]+". Revisa las restricciones y las personas autorizadas.");
  const pins=raw.pins??{};ensure(record(pins),"Asignaciones fijas no válidas.");
  const ss=new Map(slots.map(a=>[a.id,a]));
  for(const [sid,p] of Object.entries(pins)){ensure(ss.get(sid)?.eligible.includes(p),"Asignación fija no compatible: "+sid);c.pins[sid]=p;}
  return c;
}
export function totals(plan,members){const out=dict(members.map(m=>[m.id,0]));for(const a of plan)out[a.person]=(out[a.person]??0)+a.minutes;return out;}
export function targets(c,balance={},slots=expand(c)){
  const total=slots.reduce((s,a)=>s+a.minutes,0);
  const target=dict(c.members.map(m=>[m.id,total*m.share/100]));
  if(!total||!Object.values(balance).some(Boolean))return target;
  const desired=Object.entries(target).map(([p,v])=>[p,v-(balance[p]??0)]);
  let running=0,threshold=0;
  [...desired].sort((a,b)=>b[1]-a[1]).forEach(([,v],i)=>{running+=v;const t=(running-total)/(i+1);if(v>t)threshold=t;});
  return dict(desired.map(([p,v])=>[p,Math.max(0,v-threshold)]));
}
function allocateWeekly(c,previous=[],balance={},slots=expand(c),pins=c.pins??{}){
  const goal=targets(c,balance,slots),prev=new Map(previous.map(a=>[a.id,a.person])),ids=Object.keys(goal);
  const choices=a=>own(pins,a.id)?[pins[a.id]]:a.eligible;
  const score=(p,n)=>(n-goal[p])**2;
  const order=new Map(slots.map((a,i)=>[a.id,i]));
  let best=[],bs=Infinity,bc=Infinity,seed=37;
  const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
  for(let attempt=0;attempt<5;attempt++){
    const shuffled=[...slots];if(attempt)for(let i=shuffled.length-1;i>0;i--){const j=Math.floor(rand()*(i+1));[shuffled[i],shuffled[j]]=[shuffled[j],shuffled[i]];}
    shuffled.sort((a,b)=>choices(a).length-choices(b).length||b.minutes-a.minutes);
    const load=dict(ids.map(p=>[p,0]));const p=shuffled.map(a=>{
      const m=a.minutes;const delta=p=>score(p,load[p]+m)-score(p,load[p]);
      const pick=[...choices(a)].sort((x,y)=>delta(x)-delta(y)||Number(x!==prev.get(a.id))-Number(y!==prev.get(a.id))||load[x]-load[y]||ids.indexOf(x)-ids.indexOf(y))[0];
      load[pick]+=m;return {...a,person:pick};
    });
    for(let k=0;k<35;k++){
      let improved=false;
      for(const a of p){const from=a.person,m=a.minutes;let bestDelta=-1e-7,bestTo=null;for(const to of choices(a)){if(to===from)continue;const d=score(from,load[from]-m)+score(to,load[to]+m)-score(from,load[from])-score(to,load[to]);if(d<bestDelta){bestDelta=d;bestTo=to;}}
        if(bestTo){load[from]-=m;load[bestTo]+=m;a.person=bestTo;improved=true;}}
      for(let i=0;i<p.length;i++){const a=p[i],f=a.person,m=a.minutes;for(let j=i+1;j<p.length;j++){const b=p[j],t=b.person,n=b.minutes;if(f===t||m===n||!choices(a).includes(t)||!choices(b).includes(f))continue;
        if(score(f,load[f]-m+n)+score(t,load[t]-n+m)-score(f,load[f])-score(t,load[t]) < -1e-7){load[f]+=n-m;load[t]+=m-n;a.person=t;b.person=f;improved=true;break;}}}
      if(!improved)break;
    }
    const s=ids.reduce((sum,p)=>sum+score(p,load[p]),0);const changed=p.filter(a=>prev.has(a.id)&&prev.get(a.id)!==a.person).length;
    if(s<bs-1e-7||Math.abs(s-bs)<1e-7&&changed<bc){best=p;bs=s;bc=changed;}
  }
  return best.sort((a,b)=>a.day-b.day||order.get(a.id)-order.get(b.id));
}
// The weekly target (including compensation) has priority. Among plans with
// equal weekly error, minimize the sum of daily deviations from each member's
// own average. The final tie-break favors the previous assignments.
export function dailyTotals(plan,members){
  const out=dict(members.map(m=>[m.id,Array(7).fill(0)]));
  for(const a of plan)if(out[a.person])out[a.person][a.day]+=a.minutes;
  return out;
}
export function dailyVariance(plan,members,span=7){
  return Object.values(dailyTotals(plan,members)).reduce((sum,days)=>{
    const total=days.reduce((n,x)=>n+x,0);
    return sum+span*days.reduce((n,x)=>n+x*x,0)-total*total;
  },0);
}
export function allocate(c,previous=[],balance={},slots=expand(c),pins=c.pins??{},span=7){
  const goal=targets(c,balance,slots),prev=new Map(previous.map(a=>[a.id,a.person]));
  const ids=c.members.map(m=>m.id),index=new Map(ids.map((p,i)=>[p,i]));
  const choices=slots.map(a=>(own(pins,a.id)?[pins[a.id]]:a.eligible).map(p=>index.get(p)));
  const goals=ids.map(p=>goal[p]),eps=1e-7;
  const previousOwners=slots.map(a=>index.get(prev.get(a.id))??-1);
  const weekly=allocateWeekly(c,previous,balance,slots,pins),weeklyOwners=new Map(weekly.map(a=>[a.id,index.get(a.person)]));
  let best=null,seed=173;
  const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
  const indices=slots.map((_,i)=>i),byDay=slots.map(a=>a.day),minutes=slots.map(a=>a.minutes);
  const better=(w,d,ch,bw,bd,bc)=>w<bw-eps||(Math.abs(w-bw)<=eps&&(d<bd-eps||(Math.abs(d-bd)<=eps&&ch<bc)));
  function improve(owners,order){
    const loads=ids.map(()=>0),days=ids.map(()=>Array(7).fill(0));
    const add=(p,i,sign)=>{loads[p]+=sign*minutes[i];days[p][byDay[i]]+=sign*minutes[i];};
    owners.forEach((p,i)=>add(p,i,1));
    const weeklyDelta=(p,n)=>n*(2*(loads[p]-goals[p])+n);
    // Daily variance is scaled by seven to avoid fractional arithmetic:
    // 7*sum(day^2)-week^2. The weekly total may change in a move.
    const dailyDelta=(p,d1,n1,d2=-1,n2=0)=>{
      const total=n1+n2;
      if(d1===d2)return span*total*(2*days[p][d1]+total)-total*(2*loads[p]+total);
      return span*(n1*(2*days[p][d1]+n1)+(n2?n2*(2*days[p][d2]+n2):0))-total*(2*loads[p]+total);
    };
    const accepted=(w,d,ch)=>better(w,d,ch,0,0,0);
    for(let pass=0;pass<35;pass++){
      let improved=false;
      for(const i of order){
        const f=owners[i],m=minutes[i],d=byDay[i];
        let to=f,bw=0,bd=0,bc=0;
        for(const t of choices[i])if(t!==f){
          const dw=weeklyDelta(f,-m)+weeklyDelta(t,m);
          const dd=dailyDelta(f,d,-m)+dailyDelta(t,d,m);
          const dc=Number(t!==previousOwners[i])-Number(f!==previousOwners[i]);
          if(better(dw,dd,dc,bw,bd,bc)){to=t;bw=dw;bd=dd;bc=dc;}
        }
        if(to!==f){add(f,i,-1);add(to,i,1);owners[i]=to;improved=true;}
      }
      for(let x=0;x<order.length;x++){
        const i=order[x],f=owners[i],m=minutes[i],d=byDay[i];
        for(let y=x+1;y<order.length;y++){
          const j=order[y],t=owners[j],n=minutes[j],e=byDay[j];
          if(f===t||(m===n&&d===e)||!choices[i].includes(t)||!choices[j].includes(f))continue;
          const dw=weeklyDelta(f,n-m)+weeklyDelta(t,m-n);
          const dd=dailyDelta(f,d,-m,e,n)+dailyDelta(t,e,-n,d,m);
          const dc=Number(t!==previousOwners[i])+Number(f!==previousOwners[j])-Number(f!==previousOwners[i])-Number(t!==previousOwners[j]);
          if(accepted(dw,dd,dc)){
            add(f,i,-1);add(t,j,-1);add(t,i,1);add(f,j,1);owners[i]=t;owners[j]=f;
            improved=true;break;
          }
        }
      }
      if(!improved)break;
    }
    const w=loads.reduce((sum,n,i)=>sum+(n-goals[i])**2,0);
    const d=days.reduce((sum,arr,i)=>sum+span*arr.reduce((n,x)=>n+x*x,0)-loads[i]**2,0);
    const changed=owners.reduce((n,p,i)=>n+Number(previousOwners[i]>=0&&p!==previousOwners[i]),0);
    if(!best||better(w,d,changed,best.w,best.d,best.changed))best={owners:[...owners],w,d,changed};
  }
  // Start with the legacy weekly solution, so its balance cannot get worse.
  improve(slots.map(a=>weeklyOwners.get(a.id)),indices);
  if(previousOwners.every((p,i)=>choices[i].includes(p)))improve([...previousOwners],indices);
  // Deterministic restarts reduce the risk of a poor local optimum.
  for(let attempt=0;attempt<4;attempt++){
    const order=[...indices];for(let i=order.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[order[i],order[j]]=[order[j],order[i]];}
    order.sort((i,j)=>choices[i].length-choices[j].length||minutes[j]-minutes[i]);
    const loads=ids.map(()=>0),days=ids.map(()=>Array(7).fill(0)),owners=[];
    for(const i of order){
      const m=minutes[i],d=byDay[i];
      const rank=p=>2*m*(loads[p]-goals[p])+m*m;
      const dayRank=p=>2*m*(days[p][d]-goals[p]/span)+m*m;
      const candidates=[...choices[i]];
      candidates.sort((a,b)=>attempt===0?(rank(a)-rank(b)||dayRank(a)-dayRank(b)||a-b):(rank(a)+2*dayRank(a)-rank(b)-2*dayRank(b)||Number(a!==previousOwners[i])-Number(b!==previousOwners[i])||a-b));
      const p=candidates[0];owners[i]=p;loads[p]+=m;days[p][d]+=m;
    }
    improve(owners,order);
  }
  return slots.map((a,i)=>({...a,person:ids[best.owners[i]]})).sort((a,b)=>a.day-b.day);
}
export function validatePlan(c,raw){
  ensure(Array.isArray(raw),"Plan importado no válido.");
  const slots=new Map(expand(c).map(a=>[a.id,a])),seen=new Set();
  const result=raw.map(r=>{const a=slots.get(r?.id);ensure(a&&!seen.has(a.id)&&a.eligible.includes(r.person)&&(!own(c.pins,a.id)||c.pins[a.id]===r.person),"Turno duplicado, desconocido o persona no autorizada: "+r?.id);seen.add(a.id);return {...a,person:r.person};});
  ensure(seen.size===slots.size,"La planificación debe asignar todos los turnos exactamente una vez.");
  return result.sort((a,b)=>a.day-b.day);
}
// Calendar weeks, including persisted exchanges and deterministic compensation.
// A historical week always uses the target percentages in force for that week.
export const EXCHANGE_WEEKS=12;
export const lastExchangeWeek=(now=today())=>addDays(monday(now),EXCHANGE_WEEKS*7);
function cleanBalance(b){return dict(Object.entries(b).map(([p,n])=>[p,Math.round(n*1e6)/1e6]).filter(([,n])=>Math.abs(n)>1e-6));}
function template(s,w){
 const v=s.versions.filter(v=>v.from<=w).at(-1);
 return v?{config:v.config,base:v.plan,plan:v.plan,...(v.dailyBalance?{dailyBalance:true}:{})}:{config:s.versions[0].config,base:[],plan:[]};
}
const dayIndex=date=>Math.round((Date.parse(date+"T12:00:00Z")-Date.parse(monday(date)+"T12:00:00Z"))/86400000);
const byDay=(plan,start=0,end=7)=>plan.filter(a=>a.day>=start&&a.day<end);
const sections=snap=>snap.sections??[{start:0,end:7,members:snap.config.members}];
// Each slice uses the real minutes and percentages in force on those dates.
// A reset at a slice boundary never affects the preceding calendar history.
function accrue(balance,snap,end=7){
 let b={...balance};
 for(const part of sections(snap)){
  if(part.start>=end)break;
  if(part.resetBalance)b={};
  const plan=byDay(snap.plan,part.start,Math.min(part.end,end));
  const load=totals(plan,part.members),total=plan.reduce((sum,a)=>sum+a.minutes,0);
  for(const m of part.members)b[m.id]=(b[m.id]??0)+(load[m.id]??0)-total*m.share/100;
 }
 return cleanBalance(b);
}
function pickCompensation(snap,balance,slots=expand(snap.config),pins=snap.config.pins??{},span=7){
 if(!snap.base.length)return snap.base;
 const goal=targets(snap.config,{},slots),score=plan=>{
  const load=totals(plan,snap.config.members);
  return snap.config.members.reduce((n,m)=>n+((balance[m.id]??0)+load[m.id]-goal[m.id])**2,0);
 };
 if(!snap.dailyBalance){
  const alternative=allocateWeekly(snap.config,snap.base,balance,slots,pins);
  return score(alternative)<score(snap.base)-1e-7?alternative:snap.base;
 }
 const current=score(snap.base);
 if(current<1e-7)return snap.base;
 const alternative=allocate(snap.config,snap.base,balance,slots,pins,span),other=score(alternative);
 return other<current-1e-7||(Math.abs(other-current)<1e-7&&dailyVariance(alternative,snap.config.members,span)<dailyVariance(snap.base,snap.config.members,span))?alternative:snap.base;
}
// One pass for all weeks displayed: do not store ordinary generated weeks or
// alter previously confirmed exchanges. The same state always gives the same plan.
export function weekTimeline(s,first,last=first){
 const out=new Map(),initial=monday(s.versions[0].from),start=first<initial?first:initial;
 let balance={};
 const memo=new Map();
 for(let w=start;w<=last;w=addDays(w,7)){
  let snap=s.weeks[w]||template(s,w);
  // A reset is effective only from the approved version, never retroactively.
  const version=s.versions.find(v=>v.from===w);
  if(version?.resetBalance)balance={};
  const before=balance;
  if(!s.weeks[w]&&s.compensationFrom&&w>=s.compensationFrom&&snap.base.length){
   // The baseline and cumulative balance uniquely determine the candidate.
   const version=s.versions.filter(v=>v.from<=w).at(-1);
   const key=version.from+"|"+JSON.stringify(snap.config.members.map(m=>before[m.id]??0));
   if(!memo.has(key))memo.set(key,pickCompensation(snap,before));
   snap={...snap,plan:memo.get(key)};
  }
  balance=accrue(before,snap);
  if(w>=first)out.set(w,{snap:clone(snap),before:{...before},after:{...balance}});
 }
 return out;
}
export function weekView(s,w){return weekTimeline(s,w).get(w).snap;}
// Balance immediately before a date. Unlike weekly summaries, this excludes
// every assignment dated on or after that date. A scheduled reset on that
// exact date is applied by balances(), not by the pre-reset calculation.
function balancePrior(s,date){
 const w=monday(date),day=dayIndex(date);
 if(!day)return weekTimeline(s,addDays(w,-7)).get(addDays(w,-7)).after;
 const {snap,before}=weekTimeline(s,w).get(w);
 return accrue(before,snap,day);
}
export function balances(s,date){
 const w=monday(date),day=dayIndex(date),entry=weekTimeline(s,w).get(w);
 if(!day)return entry.before;
 if(sections(entry.snap).some(p=>p.start===day&&p.resetBalance))return {};
 return accrue(entry.before,entry.snap,day);
}
export function stats(snap,balance={}){
 const load=totals(snap.plan,snap.config.members),days=dailyTotals(snap.plan,snap.config.members),total=snap.plan.reduce((n,a)=>n+a.minutes,0);
 const goal=dict(snap.config.members.map(m=>[m.id,0]));
 for(const part of sections(snap)){
  const minutes=byDay(snap.plan,part.start,part.end).reduce((n,a)=>n+a.minutes,0);
  for(const m of part.members)goal[m.id]=(goal[m.id]??0)+minutes*m.share/100;
 }
 return snap.config.members.map(m=>({id:m.id,name:m.name,share:total?100*goal[m.id]/total:m.share,minutes:load[m.id],daily:days[m.id],actual:total?100*load[m.id]/total:0,target_minutes:goal[m.id],diff:load[m.id]-goal[m.id],balance:balance[m.id]??0}));
}
export function changes(a,b){const x=new Map(a.map(v=>[v.id,v])),y=new Map(b.map(v=>[v.id,v]));return unique([...x.keys(),...y.keys()]).flatMap(sid=>JSON.stringify(x.get(sid))!==JSON.stringify(y.get(sid))?[{before:x.get(sid)??null,after:y.get(sid)??null}]:[]);}
export function initialState(name,user,now){const c={name:clean(name,"Nombre del grupo"),members:[{id:"p1",name:clean(user.name||"Persona 1","Nombre",60),share:100,admin:true}],tasks:[],pins:{}};return {owner:"p1",links:{p1:user.id},invites:{},versions:[{from:monday(now),config:c,plan:[]}],weeks:{},compensationFrom:null,requests:[],notifications:[]};}
// Names belong to member IDs, not to individual planning versions. Keep historical
// assignments, percentages and balances intact while refreshing their labels.
function syncMemberNames(s,overrides={}){
 const configs=[...s.versions.map(v=>v.config),...Object.values(s.weeks).flatMap(w=>[w.config,...(w.sections??[])])];
 const current={...names(latest(s)),...overrides},aliases=new Map();
 for(const c of configs)for(const m of c.members){
  if(!aliases.has(m.name))aliases.set(m.name,new Set());
  aliases.get(m.name).add(m.id);
 }
 // Recover actor IDs in older system-generated messages only when unambiguous.
 const suffixes=[" se ha unido al grupo."," solicita cambiar «"," ha propuesto un intercambio para «"];
 for(const n of s.notifications){
  if(!n.actor){
   const matches=[...aliases].filter(([name])=>suffixes.some(suffix=>n.text.startsWith(name+suffix)));
   if(matches.length===1&&matches[0][1].size===1){
    const [old,ids]=matches[0];n.actor=[...ids][0];n.suffix=n.text.slice(old.length);
   }
  }
  if(n.actor&&typeof n.suffix==="string"&&own(current,n.actor))n.text=current[n.actor]+n.suffix;
 }
 for(const c of configs)for(const m of c.members)if(own(current,m.id))m.name=current[m.id];
}
function notify(s,recipients,text,now,actor=null){
 for(const person of unique(recipients)){
  if(own(s.links,person))s.notifications.push({id:id(),person,text:actor?(names(latest(s))[actor]??actor)+text:text,date:now,read:false,...(actor?{actor,suffix:text}:{})});
 }
 s.notifications=s.notifications.slice(-3000);
}
function sanitize(row,p){const s=clone(row.state);syncMemberNames(s);s.links=dict(Object.keys(s.links).map(p=>[p,true]));if(!isAdmin(s,p))s.invites={};s.notifications=s.notifications.filter(n=>n.person===p);s.requests.forEach(r=>{r.offers=r.offers.filter(o=>r.requester===p||o.person===p);});return {id:row.id,revision:row.revision,member:p,state:s};}
const slotMap=snap=>new Map(snap.plan.map(a=>[a.id,a]));
const available=(a,w,now)=>addDays(w,a.day)>=now;
export const refKey=r=>r.week+"|"+r.slot;
export function offerRefs(give,defaultWeek){return give.map(x=>typeof x==="string"?{week:defaultWeek,slot:x}:x);}
function validWeek(w,now){
 ensure(typeof w==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(w),"Semana no válida.");
 const d=new Date(w+"T12:00:00Z");
 ensure(!Number.isNaN(d.valueOf())&&d.toISOString().slice(0,10)===w&&monday(w)===w,"Selecciona una semana válida.");
 ensure(w>=monday(now)&&w<=lastExchangeWeek(now),"Puedes intercambiar turnos pendientes de las próximas 12 semanas.");
 return w;
}
function checkedRefs(give,defaultWeek,now){
 ensure(Array.isArray(give)&&give.length>0&&give.length<=500,"Selecciona una o varias tareas propias.");
 const refs=offerRefs(give,defaultWeek);
 for(const ref of refs){ensure(record(ref)&&typeof ref.slot==="string"&&ref.slot.length<=100,"Turno no válido.");validWeek(ref.week,now);}
 ensure(unique(refs.map(refKey)).length===refs.length,"No repitas un mismo turno.");
 return refs.map(({week,slot})=>({week,slot}));
}
function checkOffer(s,r,person,give,now){
 validWeek(r.week,now);
 const refs=checkedRefs(give,r.week,now),requested={week:r.week,slot:r.slot},asker=r.requester;
 const weeks=unique([r.week,...refs.map(x=>x.week)]).sort();
 const timeline=weekTimeline(s,weeks[0],weeks.at(-1)),snaps=new Map(weeks.map(w=>[w,timeline.get(w).snap]));
 const snap=snaps.get(r.week),a=slotMap(snap).get(r.slot);
 ensure(a&&a.person===asker&&person!==asker&&a.eligible.includes(person)&&available(a,r.week,now),"La tarea solicitada ha cambiado o ya ha pasado.");
 const other=refs.map(ref=>({ref,task:slotMap(snaps.get(ref.week)).get(ref.slot)}));
 ensure(other.every(({ref,task:b})=>b&&refKey(ref)!==refKey(requested)&&b.person===person&&b.eligible.includes(asker)&&available(b,ref.week,now)),"Alguna tarea ofrecida ha cambiado, ya ha pasado o no es compatible.");
 return {snap,a,other,refs,snaps};
}
function protectedSlots(s,from){
 const week=monday(from),dates=new Map();
 for(const r of s.requests.filter(r=>r.status==="accepted")){
  const refs=[{week:r.week,slot:r.slot},...offerRefs(r.offers.find(o=>o.status==="accepted")?.give||[],r.week)];
  for(const ref of refs){
   if(ref.week<week)continue;
   if(!dates.has(ref.week))dates.set(ref.week,new Set());
   dates.get(ref.week).add(ref.slot);
  }
 }
 const result=new Map();
 for(const [w,ids] of dates){
  const snap=s.weeks[w]??weekView(s,w);
  const locked=snap.plan.filter(a=>ids.has(a.id)&&addDays(w,a.day)>=from);
  if(locked.length)result.set(w,clone(locked));
 }
 return result;
}
function periodPlan(config,templateBase,previous,balance,startDay,protectedTurns=[],useImported=false){
 // The new percentages/targets refer only to the remaining real minutes.
 const slotMap=new Map(byDay(expand(config),startDay).map(a=>[a.id,a]));
 const pins={...config.pins};
 for(const a of protectedTurns){
  // Keep the accepted assignment, but refresh restrictions for potential
  // further exchanges, even when the task was removed from the template.
  const task=config.tasks.find(t=>t.id===a.task);
  const eligible=a.eligible.filter(p=>!restrictionSource(config.members.find(m=>m.id===p),task,a.day));
  slotMap.set(a.id,{...a,eligible});pins[a.id]=a.person;
 }
 const slots=[...slotMap.values()].sort((a,b)=>a.day-b.day);
 const prior=byDay(previous,startDay),span=7-startDay;
 let base;
 if(useImported){
  const owners=new Map(templateBase.map(a=>[a.id,a.person]));
  base=slots.map(a=>({...a,person:pins[a.id]??owners.get(a.id)}));
 }else base=allocate(config,prior.length?prior:templateBase,{},slots,pins,span);
 const plan=pickCompensation({config,base,plan:base,dailyBalance:true},balance,slots,pins,span);
 return {config,base,plan,dailyBalance:true,...(protectedTurns.length?{locked:true}:{})};
}
function clippedSections(snap,start,end){
 return sections(snap).filter(p=>p.start<end&&p.end>start).map(p=>({...p,start:Math.max(p.start,start),end:Math.min(p.end,end),...(p.start<start?{resetBalance:false}:{})}));
}
function combineWeek(old,period,startDay,resetBalance){
 if(!startDay)return period;
 // A member removed from the config may still appear on a historical day.
 const memberMap=new Map([...old.config.members,...period.config.members].map(m=>[m.id,m]));
 return {config:{...period.config,members:[...memberMap.values()]},
  base:[...byDay(old.base,0,startDay),...period.base],
  plan:[...byDay(old.plan,0,startDay),...period.plan],
  sections:[...clippedSections(old,0,startDay),{start:startDay,end:7,members:period.config.members,...(resetBalance?{resetBalance:true}:{})}],
  dailyBalance:true,...(old.locked||period.locked?{locked:true}:{})};
}
function invalidateRequests(s,now){
 // A new compensation may change unconfirmed requests. Close only ones
 // whose assignments are no longer valid, and tell the affected members.
 const open=s.requests.filter(r=>r.status==="open"&&r.week>=monday(now));
 if(!open.length)return;
 const refs=open.flatMap(r=>[r.week,...r.offers.filter(o=>o.status==="pending").flatMap(o=>offerRefs(o.give,r.week).map(x=>x.week))]).filter(w=>w>=monday(now)&&w<=lastExchangeWeek(now));
 if(!refs.length)return;
 refs.sort(); const timeline=weekTimeline(s,refs[0],refs.at(-1));
 const find=(w,slot)=>timeline.get(w)?.snap.plan.find(a=>a.id===slot);
 for(const r of open){
  const a=find(r.week,r.slot);
  if(!a||a.person!==r.requester){r.status="cancelled";notify(s,[r.requester,...r.offers.filter(o=>o.status==="pending").map(o=>o.person)],"Solicitud cerrada porque el turno ha cambiado.",now);continue;}
  for(const o of r.offers.filter(o=>o.status==="pending")){
   if(!a.eligible.includes(o.person)||offerRefs(o.give,r.week).some(ref=>{const b=find(ref.week,ref.slot);return !b||b.person!==o.person||!b.eligible.includes(r.requester)||!available(b,ref.week,now);})){
    o.status="rejected";notify(s,[r.requester,o.person],"Oferta cerrada porque uno de los turnos ya no está disponible.",now);
   }
  }
 }
}
export function prepare(s,p,raw,useImported,now,keepBalance=true){
  ensure(isAdmin(s,p),"Solo administradores.",403);
  const c=validateConfig(raw),old=latest(s),nm=new Map(c.members.map(m=>[m.id,m]));
  ensure(Object.keys(s.links).every(p=>nm.has(p)),"No se pueden eliminar cuentas vinculadas.");
  nm.get(s.owner).admin=true;
  if(p!==s.owner)ensure(c.members.every(m=>m.admin===(old.members.find(x=>x.id===m.id)?.admin??false)),"Solo el propietario puede nombrar administradores.",403);
  const effective=addDays(now,1),w=monday(effective),startDay=dayIndex(effective);
  const oldSnap=weekView(s,w),protectedByWeek=protectedSlots(s,effective);
  // A new restriction must not silently break a previously agreed exchange.
  // Stop before saving any proposal, including conflicts in later weeks.
  for(const [date,turns] of protectedByWeek)for(const a of turns){
    const member=nm.get(a.person),task=c.tasks.find(t=>t.id===a.task);
    ensure(!restrictionSource(member,task,a.day),"La restricción de "+member?.name+" entra en conflicto con un intercambio confirmado: «"+a.name+"» del "+addDays(date,a.day)+". Revisa esa restricción.");
  }
  const templateBase=useImported&&raw.plan?validatePlan(c,raw.plan):allocate(c,latestPlan(s));
  // Always use the actual prior balance through today, without a previously
  // scheduled reset for tomorrow. The latest approved choice wins.
  const balance=keepBalance?balancePrior(s,effective):{},resetBalance=!keepBalance;
  const period=periodPlan(c,templateBase,oldSnap.base,balance,startDay,protectedByWeek.get(w)??[],useImported&&Boolean(raw.plan));
  const oldPeriod={...oldSnap,base:byDay(oldSnap.base,startDay),plan:byDay(oldSnap.plan,startDay),sections:clippedSections(oldSnap,startDay,7)};
  const protectedUntil=[...protectedByWeek.keys()].sort().at(-1)||null;
  return {dayStart:true,startDay,dailyBalance:true,config:c,templateBase,base:period.base,plan:period.plan,from:effective,balance,keepBalance,resetBalance,compensate:true,protectedUntil,protectedCount:[...protectedByWeek.values()].reduce((n,a)=>n+a.length,0),pendingRequests:s.requests.filter(r=>r.status==="open"&&r.week>=monday(now)).length,oldNames:names(oldSnap.config),newNames:names(c),beforeStats:stats(oldPeriod),afterStats:stats(period,balance),baseStats:stats({...period,plan:period.base}),diff:changes(oldPeriod.plan,period.plan),baseDiff:changes(oldPeriod.base,period.base)};
}
const latestPlan=s=>s.versions.at(-1).plan;
function applyProposal(s,p,now){
  const start=p.from,w=monday(start),startDay=dayIndex(start);
  ensure(p.dayStart===true&&start===addDays(now,1),"La propuesta ha caducado. Vuelve a calcular para que el reparto empiece mañana.",409);
  syncMemberNames(s,names(p.config));
  const previous=weekView(s,w),protectedByWeek=protectedSlots(s,start);
  const period={config:p.config,base:p.base,plan:p.plan,dailyBalance:true,...(protectedByWeek.has(w)?{locked:true}:{})};
  s.versions=s.versions.filter(v=>v.from<start);s.versions.push({from:start,dayStart:true,config:p.config,plan:p.templateBase,dailyBalance:true,...(p.resetBalance?{resetBalance:true}:{})});
  s.weeks=dict(Object.entries(s.weeks).filter(([date])=>date<w));
  s.weeks[w]=combineWeek(previous,period,startDay,p.resetBalance);
  s.compensationFrom=s.compensationFrom&&s.compensationFrom<w?s.compensationFrom:w;
  // Confirmed exchanges in later weeks remain exactly assigned; recalculate
  // every other turn under the new configuration and evolving balance.
  for(const [date,locked] of [...protectedByWeek].sort(([a],[b])=>a.localeCompare(b))){
   if(date===w)continue;
   const balance=balances(s,date);
   s.weeks[date]=periodPlan(p.config,p.templateBase,p.templateBase,balance,0,locked,true);
  }
  for(const m of p.config.members){if(!own(s.links,m.id)&&!own(s.invites,m.id))s.invites[m.id]=id();}
  s.invites=dict(Object.entries(s.invites).filter(([mid])=>p.config.members.some(m=>m.id===mid)&&!own(s.links,mid)));
  // Only invalidate requests or pending offers that actually cease to be compatible.
  invalidateRequests(s,now);
  notify(s,Object.keys(s.links),"Nueva planificación aprobada desde el "+start+".",now);
}
/** Each mutating action uses an optimistic revision check, even for joining via invite. */
export async function dispatch(repo,user,req,now=today()){
  ensure(user?.id,"Sesión no válida.",401);ensure(record(req),"Petición no válida.");
  if(req.action==="list"){const rows=await repo.list(user.id);return {groups:rows.flatMap(row=>{const p=memberOf(row.state,user.id);return p?[{id:row.id,name:latest(row.state).name,member:p,admin:isAdmin(row.state,p)}]:[];})};}
  if(req.action==="create"){const row=await repo.insert(initialState(req.name,user,now));return sanitize(row,"p1");}
  if(req.action==="join"){const code=clean(req.code,"Código de invitación",100),row=await repo.findInvite(code);ensure(row,"Código no válido o ya utilizado.",404);
    const s=row.state,person=Object.keys(s.invites).find(p=>s.invites[p]===code);ensure(person&&!memberOf(s,user.id)&&!own(s.links,person),"Invitación no disponible.");
    s.links[person]=user.id;delete s.invites[person];notify(s,[s.owner]," se ha unido al grupo.",now,person);return sanitize(await repo.update(row,s),person);}
  const row=await repo.get(req.gid);ensure(row,"Grupo no encontrado.",404);const s=row.state,p=memberOf(s,user.id);
  ensure(p,"No perteneces a este grupo.",403);
  if(req.action==="get")return sanitize(row,p);
  syncMemberNames(s);
  if(req.action==="rename-member"){
    ensure(req.revision===row.revision,"El grupo ha cambiado. Recarga y vuelve a intentarlo.",409);
    const mid=ident(req.member);
    ensure(mid===p||isAdmin(s,p),"Solo puedes cambiar tu propio nombre.",403);
    ensure(latest(s).members.some(m=>m.id===mid),"Miembro no encontrado.",404);
    syncMemberNames(s,{[mid]:clean(req.name,"Nombre",60)});
    return sanitize(await repo.update(row,s),p);
  }
  if(req.action==="delete-group"){
    ensure(req.confirm===true,"Confirma que quieres eliminar todos los datos del grupo.");
    ensure(req.revision===row.revision,"El grupo ha cambiado. Recarga y vuelve a intentarlo.",409);
    await repo.remove(row);
    return {deleted:true};
  }
  if(req.action==="preview"){
    ensure(req.revision===undefined||req.revision===row.revision,"El grupo ha cambiado. Vuelve a abrir Configurar reparto antes de calcular.",409);
    ensure(req.keepBalance===undefined||typeof req.keepBalance==="boolean","Selecciona si quieres conservar el saldo acumulado.");
    const proposal=prepare(s,p,req.config,req.useImported===true,now,req.keepBalance!==false);
    const draftId=await repo.saveDraft({gid:row.id,user_id:user.id,revision:row.revision,payload:proposal});
    return {draftId,revision:row.revision,proposal};
  }
  if(req.action==="approve"){
    ensure(isAdmin(s,p),"Solo administradores.",403);
    const d=await repo.getDraft(req.draftId);ensure(d&&d.gid===row.id&&d.user_id===user.id&&d.revision===row.revision,"Propuesta caducada. Vuelve a calcular.",409);
    applyProposal(s,d.payload,now);return sanitize(await repo.update(row,s),p);
  }
  if(req.action==="read-notices"){s.notifications.forEach(n=>{if(n.person===p)n.read=true;});return sanitize(await repo.update(row,s),p);}
  if(req.action==="request"){
    const w=validWeek(req.week??monday(now),now);
    const snap=weekView(s,w),a=slotMap(snap).get(req.slot);ensure(a&&a.person===p&&available(a,w,now),"Solo puedes solicitar cambios de tus tareas pendientes.");
    ensure(!s.requests.some(r=>r.week===w&&r.slot===a.id&&r.status==="open"),"Ya existe una petición para este turno.");
    const recipients=a.eligible.filter(x=>x!==p&&own(s.links,x));ensure(recipients.length,"Ningún otro miembro vinculado puede hacer esta tarea.");
    s.requests.push({id:id(),week:w,slot:a.id,requester:p,status:"open",note:typeof req.note==="string"?req.note.trim().slice(0,250):"",offers:[]});
    notify(s,recipients," solicita cambiar «"+a.name+"» ("+addDays(w,a.day)+").",now,p);
    return sanitize(await repo.update(row,s),p);
  }
  const r=s.requests.find(r=>r.id===req.rid);ensure(r&&r.status==="open"&&r.week>=monday(now)&&r.week<=lastExchangeWeek(now),"Solicitud no disponible.",409);
  if(req.action==="cancel"){
    ensure(r.requester===p,"No puedes cancelar esta petición.",403);r.status="cancelled";notify(s,r.offers.filter(o=>o.status==="pending").map(o=>o.person),"Solicitud de intercambio cancelada.",now);
  }else if(req.action==="offer"){
    const {snap,a,refs}=checkOffer(s,r,p,req.give,now);ensure(!r.offers.some(o=>o.person===p&&o.status==="pending"),"Ya tienes una oferta pendiente.");
    r.offers.push({id:id(),person:p,give:refs,status:"pending"});notify(s,[r.requester]," ha propuesto un intercambio para «"+a.name+"».",now,p);
  }else if(["accept","reject","withdraw"].includes(req.action)){
    const o=r.offers.find(o=>o.id===req.oid);ensure(o&&o.status==="pending","Oferta no disponible.",409);
    if(req.action==="withdraw"){ensure(o.person===p,"No puedes retirar esta oferta.",403);o.status="withdrawn";notify(s,[r.requester],"Oferta retirada.",now);}
    else{ensure(r.requester===p,"Solo el solicitante puede aceptar o rechazar.",403);
      if(req.action==="reject"){o.status="rejected";notify(s,[o.person],"Tu oferta ha sido rechazada.",now);}
      else{
        const {a,other,snaps}=checkOffer(s,r,o.person,o.give,now);
        a.person=o.person;for(const {task} of other)task.person=p;
        for(const [w,snap] of snaps)s.weeks[w]={...snap,locked:true};
        r.status="accepted";o.status="accepted";r.offers.forEach(x=>{if(x.status==="pending")x.status="rejected";});
        const touched=[...snaps.keys()].sort(),from=addDays(touched.at(-1),7);
        // Keep the agreed weeks intact. Compensation begins after the last
        // exchanged week, with any earlier active balance schedule preserved.
        s.compensationFrom=s.compensationFrom&&s.compensationFrom<from?s.compensationFrom:from;
        invalidateRequests(s,now);
        notify(s,[o.person,p],"Intercambio confirmado. Semanas actualizadas: "+touched.join(", ")+". El saldo se compensará en las siguientes semanas.",now);
      }
    }
  }else fail("Acción desconocida.",404);
  return sanitize(await repo.update(row,s),p);
}
