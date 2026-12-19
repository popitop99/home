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
export function expand(config){return config.tasks.flatMap(t=>t.days.flatMap(day=>Array.from({length:t.times},(_,i)=>({id:t.id+":"+day+":"+(i+1),task:t.id,name:t.name,day,turn:i+1,turns:t.times,minutes:t.minutes,eligible:[...t.eligible]}))));}
export function validateConfig(raw){
  ensure(record(raw),"El JSON debe ser un objeto.");
  ensure(Array.isArray(raw.members)&&raw.members.length>=1&&raw.members.length<=24,"Entre 1 y 24 miembros.");
  ensure(Array.isArray(raw.tasks)&&raw.tasks.length<=100,"Como máximo 100 tareas.");
  const members=raw.members.map(m=>{ensure(record(m),"Miembro no válido.");const share=numeric(m.share,0,100,"Porcentaje");ensure(Math.abs(share*100-Math.round(share*100))<1e-6,"Usa hasta dos decimales en el porcentaje.");return {id:ident(m.id),name:clean(m.name,"Nombre",60),share,admin:m.admin===true};});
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
    return {id:ident(t.id),name,minutes:numeric(t.minutes,1,1440,"Minutos",true),frequency:t.frequency,times,days,eligible:unique(t.eligible)};
  });
  ensure(unique(tasks.map(t=>t.id)).length===tasks.length,"Identificadores de tareas repetidos.");
  const c={name:clean(raw.name,"Nombre del grupo"),members,tasks,pins:{}};
  const slots=expand(c);ensure(slots.length<=500,"Como máximo 500 turnos por semana.");
  const pins=raw.pins??{};ensure(record(pins),"Asignaciones fijas no válidas.");
  const ss=new Map(slots.map(a=>[a.id,a]));
  for(const [sid,p] of Object.entries(pins)){ensure(ss.get(sid)?.eligible.includes(p),"Asignación fija no compatible: "+sid);c.pins[sid]=p;}
  return c;
}
export function totals(plan,members){const out=dict(members.map(m=>[m.id,0]));for(const a of plan)out[a.person]=(out[a.person]??0)+a.minutes;return out;}
export function targets(c,balance={}){
  const total=expand(c).reduce((s,a)=>s+a.minutes,0);
  const target=dict(c.members.map(m=>[m.id,total*m.share/100]));
  if(!total||!Object.values(balance).some(Boolean))return target;
  const desired=Object.entries(target).map(([p,v])=>[p,v-(balance[p]??0)]);
  let running=0,threshold=0;
  [...desired].sort((a,b)=>b[1]-a[1]).forEach(([,v],i)=>{running+=v;const t=(running-total)/(i+1);if(v>t)threshold=t;});
  return dict(desired.map(([p,v])=>[p,Math.max(0,v-threshold)]));
}
export function allocate(c,previous=[],balance={}){
  const slots=expand(c),goal=targets(c,balance),prev=new Map(previous.map(a=>[a.id,a.person])),ids=Object.keys(goal);
  const choices=a=>own(c.pins??{},a.id)?[c.pins[a.id]]:a.eligible;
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
export function validatePlan(c,raw){
  ensure(Array.isArray(raw),"Plan importado no válido.");
  const slots=new Map(expand(c).map(a=>[a.id,a])),seen=new Set();
  const result=raw.map(r=>{const a=slots.get(r?.id);ensure(a&&!seen.has(a.id)&&a.eligible.includes(r.person)&&(!own(c.pins,a.id)||c.pins[a.id]===r.person),"Turno duplicado, desconocido o persona no autorizada: "+r?.id);seen.add(a.id);return {...a,person:r.person};});
  ensure(seen.size===slots.size,"La planificación debe asignar todos los turnos exactamente una vez.");
  return result.sort((a,b)=>a.day-b.day);
}
export function weekView(s,w){if(s.weeks[w])return clone(s.weeks[w]);const v=s.versions.filter(v=>v.from<=w).at(-1);return v?{config:clone(v.config),base:clone(v.plan),plan:clone(v.plan)}:{config:clone(s.versions[0].config),base:[],plan:[]};}
export function balances(s,before){const b={};for(const [w,snap] of Object.entries(s.weeks)){if(w>=before)continue;for(const a of snap.plan)b[a.person]=(b[a.person]??0)+a.minutes;for(const a of snap.base)b[a.person]=(b[a.person]??0)-a.minutes;}return b;}
export function stats(snap,balance={}){const load=totals(snap.plan,snap.config.members),goal=targets(snap.config),total=Object.values(load).reduce((s,n)=>s+n,0);return snap.config.members.map(m=>({id:m.id,name:m.name,share:m.share,minutes:load[m.id],actual:total?100*load[m.id]/total:0,target_minutes:goal[m.id],diff:load[m.id]-goal[m.id],balance:balance[m.id]??0}));}
export function changes(a,b){const x=new Map(a.map(v=>[v.id,v])),y=new Map(b.map(v=>[v.id,v]));return unique([...x.keys(),...y.keys()]).flatMap(sid=>JSON.stringify(x.get(sid))!==JSON.stringify(y.get(sid))?[{before:x.get(sid)??null,after:y.get(sid)??null}]:[]);}
export function initialState(name,user,now){const c={name:clean(name,"Nombre del grupo"),members:[{id:"p1",name:clean(user.name||"Persona 1","Nombre",60),share:100,admin:true}],tasks:[],pins:{}};return {owner:"p1",links:{p1:user.id},invites:{},versions:[{from:monday(now),config:c,plan:[]}],weeks:{},requests:[],notifications:[]};}
function notify(s,recipients,text,now){for(const person of unique(recipients)){if(own(s.links,person))s.notifications.push({id:id(),person,text,date:now,read:false});}s.notifications=s.notifications.slice(-3000);}
function sanitize(row,p){const s=clone(row.state);s.links=dict(Object.keys(s.links).map(p=>[p,true]));if(!isAdmin(s,p))s.invites={};s.notifications=s.notifications.filter(n=>n.person===p);s.requests.forEach(r=>{r.offers=r.offers.filter(o=>r.requester===p||o.person===p);});return {id:row.id,revision:row.revision,member:p,state:s};}
const slotMap=snap=>new Map(snap.plan.map(a=>[a.id,a]));
const available=(a,w,now)=>addDays(w,a.day)>=now;
function checkOffer(s,r,person,give,now){const snap=weekView(s,r.week),slots=slotMap(snap),a=slots.get(r.slot),asker=r.requester;
  ensure(a&&a.person===asker&&person!==asker&&a.eligible.includes(person)&&available(a,r.week,now),"La tarea solicitada ha cambiado o ya ha pasado.");
  ensure(Array.isArray(give)&&give.length>0&&give.length<=500&&give.length===unique(give).length,"Selecciona una o varias tareas propias.");
  const other=give.map(x=>slots.get(x));ensure(other.every(b=>b&&b.id!==a.id&&b.person===person&&b.eligible.includes(asker)&&available(b,r.week,now)),"Alguna tarea ofrecida ha cambiado o no es compatible.");
  return {snap,a,other};
}
export function prepare(s,p,raw,useImported,now){
  ensure(isAdmin(s,p),"Solo administradores.",403);
  const c=validateConfig(raw),old=latest(s),nm=new Map(c.members.map(m=>[m.id,m]));
  ensure(Object.keys(s.links).every(p=>nm.has(p)),"No se pueden eliminar cuentas vinculadas.");
  nm.get(s.owner).admin=true;
  if(p!==s.owner)ensure(c.members.every(m=>m.admin===(old.members.find(x=>x.id===m.id)?.admin??false)),"Solo el propietario puede nombrar administradores.",403);
  const effective=s.versions.some(v=>v.plan.length)?nextWeek(now):monday(now);
  const oldSnap=weekView(s,effective),base=useImported&&raw.plan?validatePlan(c,raw.plan):allocate(c,oldSnap.base),balance=balances(s,effective);
  const plan=Object.values(balance).some(Boolean)?allocate(c,base,balance):clone(base);
  return {config:c,base,plan,from:effective,balance,oldNames:names(oldSnap.config),newNames:names(c),beforeStats:stats(oldSnap),afterStats:stats({config:c,plan},balance),baseStats:stats({config:c,plan:base}),diff:changes(oldSnap.plan,plan),baseDiff:changes(oldSnap.base,base)};
}
function applyProposal(s,p,now){const start=p.from;ensure(start>=monday(now),"La propuesta ha caducado. Vuelve a calcular.");
  s.versions=s.versions.filter(v=>v.from<start);s.versions.push({from:start,config:p.config,plan:p.base});
  s.weeks=dict(Object.entries(s.weeks).filter(([w])=>w<start));
  if(changes(p.plan,p.base).length)s.weeks[start]={config:p.config,base:p.base,plan:p.plan};
  for(const m of p.config.members){if(!own(s.links,m.id)&&!own(s.invites,m.id))s.invites[m.id]=id();}
  s.invites=dict(Object.entries(s.invites).filter(([mid])=>p.config.members.some(m=>m.id===mid)&&!own(s.links,mid)));
  for(const r of s.requests){if(r.week>=start&&r.status==="open")r.status="cancelled";}
  notify(s,Object.keys(s.links),"Nueva planificación aprobada desde el "+start+".",now);
}
/** Each mutating action uses an optimistic revision check, even for joining via invite. */
export async function dispatch(repo,user,req,now=today()){
  ensure(user?.id,"Sesión no válida.",401);ensure(record(req),"Petición no válida.");
  if(req.action==="list"){const rows=await repo.list(user.id);return {groups:rows.flatMap(row=>{const p=memberOf(row.state,user.id);return p?[{id:row.id,name:latest(row.state).name,member:p,admin:isAdmin(row.state,p)}]:[];})};}
  if(req.action==="create"){const row=await repo.insert(initialState(req.name,user,now));return sanitize(row,"p1");}
  if(req.action==="join"){const code=clean(req.code,"Código de invitación",100),row=await repo.findInvite(code);ensure(row,"Código no válido o ya utilizado.",404);
    const s=row.state,person=Object.keys(s.invites).find(p=>s.invites[p]===code);ensure(person&&!memberOf(s,user.id)&&!own(s.links,person),"Invitación no disponible.");
    s.links[person]=user.id;delete s.invites[person];notify(s,[s.owner],names(latest(s))[person]+" se ha unido al grupo.",now);return sanitize(await repo.update(row,s),person);}
  const row=await repo.get(req.gid);ensure(row,"Grupo no encontrado.",404);const s=row.state,p=memberOf(s,user.id);
  ensure(p,"No perteneces a este grupo.",403);
  if(req.action==="get")return sanitize(row,p);
  if(req.action==="preview"){
    const proposal=prepare(s,p,req.config,req.useImported===true,now);
    const draftId=await repo.saveDraft({gid:row.id,user_id:user.id,revision:row.revision,payload:proposal});
    return {draftId,revision:row.revision,proposal};
  }
  if(req.action==="approve"){
    ensure(isAdmin(s,p),"Solo administradores.",403);
    const d=await repo.getDraft(req.draftId);ensure(d&&d.gid===row.id&&d.user_id===user.id&&d.revision===row.revision,"Propuesta caducada. Vuelve a calcular.",409);
    applyProposal(s,d.payload,now);return sanitize(await repo.update(row,s),p);
  }
  if(req.action==="read-notices"){s.notifications.forEach(n=>{if(n.person===p)n.read=true;});return sanitize(await repo.update(row,s),p);}
  const w=monday(now);
  if(req.action==="request"){
    const snap=weekView(s,w),a=slotMap(snap).get(req.slot);ensure(a&&a.person===p&&available(a,w,now),"Solo puedes solicitar cambios de tus tareas pendientes.");
    ensure(!s.requests.some(r=>r.week===w&&r.slot===a.id&&r.status==="open"),"Ya existe una petición para este turno.");
    const recipients=a.eligible.filter(x=>x!==p&&own(s.links,x));ensure(recipients.length,"Ningún otro miembro vinculado puede hacer esta tarea.");
    s.requests.push({id:id(),week:w,slot:a.id,requester:p,status:"open",note:typeof req.note==="string"?req.note.trim().slice(0,250):"",offers:[]});
    notify(s,recipients,names(snap.config)[p]+" solicita cambiar «"+a.name+"» ("+DAYS[a.day]+").",now);
    return sanitize(await repo.update(row,s),p);
  }
  const r=s.requests.find(r=>r.id===req.rid);ensure(r&&r.status==="open"&&r.week===w,"Solicitud no disponible.",409);
  if(req.action==="cancel"){
    ensure(r.requester===p,"No puedes cancelar esta petición.",403);r.status="cancelled";notify(s,r.offers.filter(o=>o.status==="pending").map(o=>o.person),"Solicitud de intercambio cancelada.",now);
  }else if(req.action==="offer"){
    const {snap,a}=checkOffer(s,r,p,req.give,now);ensure(!r.offers.some(o=>o.person===p&&o.status==="pending"),"Ya tienes una oferta pendiente.");
    r.offers.push({id:id(),person:p,give:req.give,status:"pending"});notify(s,[r.requester],names(snap.config)[p]+" ha propuesto un intercambio para «"+a.name+"».",now);
  }else if(["accept","reject","withdraw"].includes(req.action)){
    const o=r.offers.find(o=>o.id===req.oid);ensure(o&&o.status==="pending","Oferta no disponible.",409);
    if(req.action==="withdraw"){ensure(o.person===p,"No puedes retirar esta oferta.",403);o.status="withdrawn";notify(s,[r.requester],"Oferta retirada.",now);}
    else{ensure(r.requester===p,"Solo el solicitante puede aceptar o rechazar.",403);
      if(req.action==="reject"){o.status="rejected";notify(s,[o.person],"Tu oferta ha sido rechazada.",now);}
      else{const {snap,a,other}=checkOffer(s,r,o.person,o.give,now);
        a.person=o.person;for(const b of other)b.person=p;s.weeks[w]=snap;r.status="accepted";o.status="accepted";
        const affected=new Set([a.id,...o.give]);for(const x of s.requests){if(x.week===w&&x.status==="open"&&affected.has(x.slot)){x.status="cancelled";notify(s,[x.requester],"Solicitud cerrada porque el turno ha cambiado.",now);}}
        r.offers.forEach(x=>{if(x.status==="pending")x.status="rejected";});notify(s,[o.person,p],"Intercambio confirmado. Se actualiza la semana "+w+".",now);}
    }
  }else fail("Acción desconocida.",404);
  return sanitize(await repo.update(row,s),p);
}
