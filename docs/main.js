import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./config.js";
import { DAYS, today, monday, addDays, nextWeek, latest, names, isAdmin, weekView, weekTimeline, balances, stats, changes, lastExchangeWeek, offerRefs, refKey,
  validateConfig, allocate, dispatch, Problem, initialState } from "./domain.mjs?v=8";
import { mountEditor } from "./editor.js?v=8";

const app=document.getElementById("app"),ready=Boolean(SUPABASE_URL&&SUPABASE_PUBLISHABLE_KEY);
let supabase=null,session=null,activeUser=null,demo=false,groups=[],group=null,screen="groups",week=monday(),view="mine",matrix=false,preview=null;
let notice="",noticeKind="success",busy=false,clientPromise=null,authEmail="",selectedSwapSlot="",swapWeek=monday(),swapNote="";
const authRedirect=()=>new URL("./",location.href).href;
// Load the pinned, locally hosted SDK before any real authentication action.
// Entering or restoring the demonstration must never skip initialization permanently.
async function authClient(){
  if(!ready)throw new Error("La conexión con Supabase aún no está configurada.");
  if(supabase)return supabase;
  if(!clientPromise)clientPromise=(async()=>{
    if(!window.supabase?.createClient){
      await new Promise((resolve,reject)=>{
        const script=document.createElement("script");
        const timer=setTimeout(()=>{script.remove();reject(new Error("No se pudo cargar el servicio de acceso. Inténtalo de nuevo."));},12000);
        script.src=new URL("./vendor/supabase-2.49.4/supabase.js",import.meta.url).href;
        script.onload=()=>{clearTimeout(timer);resolve();};
        script.onerror=()=>{clearTimeout(timer);script.remove();reject(new Error("No se pudo cargar el servicio de acceso. Inténtalo de nuevo."));};
        document.head.append(script);
      });
    }
    if(typeof window.supabase?.createClient!=="function")throw new Error("No se pudo inicializar la conexión. Recarga la página.");
    supabase=window.supabase.createClient(SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY);
    if(!supabase?.auth){supabase=null;throw new Error("No se pudo inicializar la conexión. Inténtalo de nuevo.");}
    return supabase;
  })().catch(e=>{clientPromise=null;throw e;});
  return clientPromise;
}
function authError(e){
  const messages={
    email_not_confirmed:"Tu correo aún no está confirmado. Busca el mensaje de EnCasa (también en correo no deseado) o pulsa Reenviar confirmación.",
    invalid_credentials:"El correo o la contraseña no son correctos.",
    email_exists:"Ya existe una cuenta con ese correo. Inicia sesión o reenvía la confirmación.",
    user_already_exists:"Ya existe una cuenta con ese correo. Inicia sesión o reenvía la confirmación.",
    over_email_send_rate_limit:"Se han solicitado demasiados correos. Espera un minuto antes de volver a intentarlo.",
    over_request_rate_limit:"Demasiados intentos. Espera unos minutos.",
    otp_expired:"El enlace de confirmación ha caducado o ya se ha utilizado. Solicita uno nuevo."
  };
  return messages[e?.code]||e?.message||"Ha ocurrido un error.";
}
async function openSession(next){
  if(!next?.user)throw new Error("No se pudo iniciar sesión. Inténtalo de nuevo.");
  session=next;await loadGroups();
  activeUser={id:session.user.id,name:session.user.user_metadata?.name||session.user.email?.split("@")[0]||"Persona"};
}
const E=v=>String(v??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
const attr=E;
const euroDate=w=>w.split("-").reverse().join("/");
const short=w=>w.slice(8)+"/"+w.slice(5,7);
const fmt=x=>Number(x).toLocaleString("es-ES",{maximumFractionDigits:1});
const total=p=>p.reduce((s,a)=>s+a.minutes,0);
const btn=(text,action,cls="secondary",data="")=>`<button type="button" class="${cls}" data-action="${action}" ${data}>${E(text)}</button>`;
const sectionHead=(title,desc,action="")=>`<div class="section-head"><div><h2>${E(title)}</h2>${desc?`<p class="muted">${E(desc)}</p>`:""}</div>${action}</div>`;
const header=(title,desc,action="")=>`<div class="page-head"><div><h1>${E(title)}</h1>${desc?`<p class="muted">${E(desc)}</p>`:""}</div>${action}</div>`;
const flash=()=>notice?`<div class="flash ${noticeKind}" role="status">${E(notice)}</div>`:"";
function say(msg,kind="success"){notice=msg;noticeKind=kind;}
function err(e){say(authError(e),"error");const f=document.querySelector("#live-error");if(f){f.textContent=notice;f.hidden=false;f.scrollIntoView({block:"nearest"});}else render();}
async function guard(fn){if(busy)return;busy=true;try{notice="";await fn();}catch(e){err(e);}finally{busy=false;}}
const brand='<a class="brand" href="./"><span class="logo">⌂</span><span>EnCasa<small>ORGANIZACIÓN DEL HOGAR</small></span></a>';
const demoUsers=Array.from({length:4},(_,i)=>({id:"demo-"+(i+1),name:"Persona "+(i+1)}));
const storageKey="encasa-demo-v2";
class DemoRepo{
  read(){return JSON.parse(localStorage.getItem(storageKey)||'{"rows":[],"drafts":[]}');}
  write(d){localStorage.setItem(storageKey,JSON.stringify(d));}
  async list(uid){return this.read().rows.filter(r=>Object.values(r.state.links).includes(uid));}
  async get(id){return this.read().rows.find(r=>r.id===id)||null;}
  async findInvite(code){return this.read().rows.find(r=>Object.values(r.state.invites).includes(code))||null;}
  async insert(state){const d=this.read(),r={id:crypto.randomUUID(),revision:0,state};d.rows.push(r);this.write(d);return structuredClone(r);}
  async update(row,state){const d=this.read(),i=d.rows.findIndex(r=>r.id===row.id);if(i<0||d.rows[i].revision!==row.revision)throw new Problem("El grupo ha cambiado. Recarga la vista.",409);const r={id:row.id,revision:row.revision+1,state};d.rows[i]=r;this.write(d);return structuredClone(r);}
  async remove(row){const d=this.read(),i=d.rows.findIndex(r=>r.id===row.id);if(i<0||d.rows[i].revision!==row.revision)throw new Problem("El grupo ha cambiado. Recarga la vista.",409);d.rows.splice(i,1);d.drafts=d.drafts.filter(x=>x.gid!==row.id);d.seeded=true;this.write(d);}
  async saveDraft(draft){const d=this.read(),id=crypto.randomUUID();d.drafts=d.drafts.filter(x=>x.expires>Date.now());d.drafts.push({...draft,id,expires:Date.now()+1800000});this.write(d);return id;}
  async getDraft(id){return this.read().drafts.find(x=>x.id===id&&x.expires>Date.now())||null;}
}
const demoRepo=new DemoRepo();
async function call(action,data={}){
  const payload={action,...data};
  if(demo)return dispatch(demoRepo,activeUser,payload);
  if(!session)throw new Error("Inicia sesión.");
  const client=await authClient();
  const {data:s,error}=await client.auth.getSession();if(error||!s.session)throw new Error("Sesión caducada.");
  session=s.session;
  const r=await fetch(SUPABASE_URL.replace(/\/$/,"")+"/functions/v1/home-api",{method:"POST",
    headers:{"Content-Type":"application/json","Authorization":"Bearer "+session.access_token,"apikey":SUPABASE_PUBLISHABLE_KEY},body:JSON.stringify(payload)});
  const body=await r.json().catch(()=>({error:"El servicio no ha respondido correctamente."}));if(!r.ok)throw new Problem(body.error||"Error de conexión.",r.status);return body;
}
async function loadGroups(){groups=(await call("list")).groups;}
async function openGroup(gid,target="dashboard"){try{group=await call("get",{gid});}catch(e){if(![403,404].includes(e.status))throw e;await loadGroups();group=null;screen="groups";say("Este grupo ya no está disponible.","info");return render();}week=monday();view="mine";matrix=false;selectedSwapSlot="";swapWeek=week;swapNote="";screen=target;preview=null;render();}
async function enterDemo(){
  const data=demoRepo.read();if(!data.seeded&&!data.rows.length){
    const sample=await fetch("./example.json").then(r=>r.json());const config=validateConfig(sample),s=initialState(config.name,demoUsers[0],today());
    s.links=Object.fromEntries(config.members.map((m,i)=>[m.id,demoUsers[i].id]));s.versions=[{from:monday(),config,plan:allocate(config),dailyBalance:true}];
    await demoRepo.insert(s);
  }
  const seeded=demoRepo.read();if(!seeded.seeded){seeded.seeded=true;demoRepo.write(seeded);}
  demo=true;activeUser=demoUsers[0];sessionStorage.setItem("encasa-demo","yes");
  await loadGroups();screen="groups";group=null;render();
}
async function signOut(){if(demo){demo=false;sessionStorage.removeItem("encasa-demo");}else if(supabase)await supabase.auth.signOut();session=null;activeUser=null;group=null;screen="groups";groups=[];render();}
function authScreen(){
  app.innerHTML=`<header class="topbar">${brand}</header><main class="standalone">${flash()}
  <div class="auth-layout"><section class="auth-hero"><div class="home-art" aria-hidden="true"><span>⌂</span><span class="tiny-calendar">▦</span></div><h1>Una casa,<br>un equipo.</h1><p>Organiza las tareas, reparte el tiempo de forma justa y coordina los cambios con quienes comparten tu hogar.</p></section>
  <section class="panel auth-card"><h2>Bienvenido/a</h2><p class="muted">Accede a tus tareas y a tu grupo.</p>
  ${ready?`<form id="auth-form" class="stack"><label>Correo electrónico<input name="email" type="email" value="${attr(authEmail)}" autocomplete="email" required></label><label>Contraseña<input name="password" type="password" autocomplete="current-password" required minlength="10"></label><label id="name-row" hidden>Nombre<input name="name" maxlength="60" autocomplete="name"></label><button class="primary" type="submit" id="auth-submit">Iniciar sesión</button><button type="button" class="secondary" data-action="toggle-auth">Crear una cuenta</button><button type="button" class="text-btn" data-action="resend-confirmation">Reenviar confirmación</button></form>`:`<div class="flash info setup-note">El acceso compartido está pendiente de conectar Supabase. Puedes probar la aplicación ahora en modo demostración.</div>`}
  <div class="demo-action"><button type="button" class="secondary" data-action="demo">Probar demostración</button><p class="fine muted">Datos ficticios guardados solo en este navegador. No se sincronizan con otras personas.</p></div></section></div></main>`;
}
function demoSelector(){return demo?`<label class="demo-account">Persona de prueba<select id="demo-user">${demoUsers.map(u=>`<option value="${u.id}" ${u.id===activeUser.id?"selected":""}>${E(u.name)}</option>`).join("")}</select></label>`:"";}
function groupsScreen(){app.innerHTML=`<header class="topbar">${brand}<div class="row">${demoSelector()}${btn("Cerrar sesión","logout")}</div></header><main class="standalone">${demo?'<div class="flash info">Modo demostración · datos locales y ficticios.</div>':""}${flash()}${header("Hola, "+activeUser.name,"Elige el hogar que quieres gestionar.")}<div class="groups-grid">
  ${groups.map(g=>`<button class="panel group-card" data-action="open" data-gid="${attr(g.id)}"><span class="tile-icon">⌂</span><h2>${E(g.name)}</h2><p class="muted">${g.admin?"Administrador/a":"Miembro"}</p><span class="link">Abrir grupo →</span></button>`).join("")||'<div class="panel empty"><h2>No tienes grupos todavía</h2></div>'}
  </div><div class="two-col"><section class="panel"><h2>Crear un grupo</h2><p class="muted">Serás la persona propietaria.</p><form id="create-form" class="stack"><label>Nombre del grupo<input name="name" required maxlength="100" placeholder="Ej. Nuestra casa"></label><button class="primary" type="submit">Crear grupo</button></form></section><section class="panel"><h2>Unirme a un grupo</h2><p class="muted">Introduce tu código de invitación personal.</p><form id="join-form" class="stack"><label>Código<input name="code" required maxlength="100"></label><button class="secondary" type="submit">Unirme al grupo</button></form></section></div></main>`;}
function layout(content){
 const c=latest(group.state),admin=isAdmin(group.state,group.member),profileName=names(c)[group.member]||activeUser.name,unread=group.state.notifications.filter(n=>!n.read).length;
 const nav=(label,name,icon)=>`<button type="button" class="nav-link ${screen===name?"selected":""}" data-action="nav" data-screen="${name}"><span>${icon}</span>${label}${name==="notices"?`<b id="notice-count" class="notice-number" ${unread?"":"hidden"}>${unread}</b>`:""}</button>`;
 app.innerHTML=`<div class="shell"><aside class="sidebar">${brand}<div class="group-switch"><span class="eyebrow">TU GRUPO</span><strong>${E(c.name)}</strong>${btn("Cambiar de grupo","groups","text-btn")}</div><nav>${nav("Calendario","dashboard","▦")}${nav("Intercambios","swaps","⇄")}${nav("Avisos","notices","♧")}${nav("Ajustes del grupo","settings","⚙")}${admin?'<div class="nav-label">ADMINISTRACIÓN</div>'+nav("Configurar reparto","admin","⚙"):""}</nav>${demoSelector()}<div class="profile"><span class="avatar">${E(profileName[0]||"?")}</span><div><strong>${E(profileName)}</strong><small>${admin?"Administrador/a":"Miembro"}</small></div>${btn("Salir","logout","text-btn")}</div></aside><main class="main">${demo?'<div class="demo-banner">Demostración local · cambia de persona en el menú para probar intercambios.</div>':""}${flash()}<div id="live-error" class="flash error" hidden role="alert"></div>${content}</main></div>`;
}
function personChip(p,c){const i=c.members.findIndex(m=>m.id===p);return `<span class="person-chip color-${Math.max(0,i)%4}">${E(names(c)[p]??p)}</span>`;}
function pendingRequest(state,week,slot){
 return state.requests.find(r=>r.week===week&&r.slot===slot&&r.status==="open");
}
function exchangeReason(state,a,w,person){
 if(a.person!==person)return null;
 if(w<monday()||w>lastExchangeWeek()||addDays(w,a.day)<today())return null;
 if(!a.eligible.some(p=>p!==person))return "No hay otra persona autorizada para esta tarea.";
 if(!a.eligible.some(p=>p!==person&&Object.hasOwn(state.links,p)))return "Falta que se una otra persona autorizada al grupo.";
 return "";
}
function taskExchange(state,a,w,person,compact=false){
 const r=pendingRequest(state,w,a.id);
 if(r){
   if(w>=monday())return btn(addDays(w,a.day)<today()?"Solicitud vencida":compact?"Ver solicitud":"Cambio solicitado","show-request","small-btn swap-pending",`data-rid="${attr(r.id)}"`);
   return '<span class="tag amber">Cambio solicitado</span>';
 }
 const reason=exchangeReason(state,a,w,person);
 if(reason===null)return "";
 if(reason)return compact?`<span class="swap-unavailable" title="${attr(reason)}">No disponible</span>`:`<small class="swap-unavailable">${E(reason)}</small>`;
 return btn(compact?"Solicitar cambio":"Solicitar intercambio","start-request","small-btn swap-available",`data-slot="${attr(a.id)}" data-week="${attr(w)}"`);
}
function dashboard(){
 const s=group.state,c=latest(s),entry=weekTimeline(s,week).get(week),snap=entry.snap,m=group.member,plan=snap.plan,isCurrent=week===monday(),exchangeWeek=week>=monday()&&week<=lastExchangeWeek();
 const filterMembers=[...snap.config.members,...c.members.filter(x=>!snap.config.members.some(y=>y.id===x.id))];
 const memberNames=Object.fromEntries(filterMembers.map(x=>[x.id,x.name]));
 if(view.startsWith("member:")&&!filterMembers.some(x=>x.id===view.slice(7)))view="mine";
 const selected=view==="mine"?m:view==="group"?null:view.slice(7);
 const active=s.requests.filter(r=>r.week===week&&r.status==="open"&&plan.some(a=>a.id===r.slot&&addDays(week,a.day)>=today()));
 const openMine=plan.filter(a=>exchangeReason(s,a,week,m)===""&&!pendingRequest(s,week,a.id));
 const visible=plan.filter(a=>selected===null||a.person===selected),bs=stats(snap,entry.after);
 const taskCard=a=>`<article class="task-card" data-person="${attr(a.person)}"><span class="task-person">${personChip(a.person,snap.config)}</span><strong>${E(a.name)}</strong><small>${a.minutes} min${a.turns>1?" · Turno "+a.turn:""}</small>${taskExchange(s,a,week,m)}</article>`;
 const grid=`<div class="calendar-scroll"><div class="calendar-grid">${DAYS.map((d,i)=>{const a=visible.filter(a=>a.day===i),date=addDays(week,i);return `<section class="day ${date===today()?"today":""}"><header><span>${d.slice(0,3)}</span><b>${Number(date.slice(8))}</b><small>${total(a)} min</small></header><div class="day-tasks">${a.map(taskCard).join("")||'<div class="free">Sin tareas</div>'}</div></section>`;}).join("")}</div></div>`;
 const keys=[...new Set(visible.map(a=>a.task+":"+a.turn))];
 const table=`<div class="table-scroll"><table class="matrix"><thead><tr><th>Tarea</th>${DAYS.map((d,i)=>`<th>${d.slice(0,3)}<br>${short(addDays(week,i))}</th>`).join("")}</tr></thead><tbody>${keys.map(k=>{const a=visible.find(a=>a.task+":"+a.turn===k);return `<tr><th>${E(a.name)}${a.turns>1?" · T"+a.turn:""} <small>${a.minutes} min</small></th>${DAYS.map((d,i)=>{const x=visible.find(a=>a.task+":"+a.turn===k&&a.day===i);return `<td>${x?`<div class="matrix-slot" data-person="${attr(x.person)}">${personChip(x.person,snap.config)}${taskExchange(s,x,week,m,true)}</div>`:'<span class="muted">·</span>'}</td>`;}).join("")}</tr>`;}).join("")}</tbody></table></div>`;
 const changesThisWeek=s.versions.filter(v=>v.dayStart===true&&monday(v.from)===week);
 const balanceStart=changesThisWeek.at(-1);
 const opening=balanceStart?balances(s,balanceStart.from):null;
 const startNote=balanceStart?`<div class="flash info week-adjustment">Nueva planificación desde el ${euroDate(balanceStart.from)} · ${balanceStart.resetBalance?"saldo de partida cero para todos": "saldo conservado hasta el día anterior"}${opening&&!balanceStart.resetBalance?": "+snap.config.members.map(m=>E(m.name)+" "+fmt(opening[m.id]??0)+" min").join(" · "):""}. El saldo de abajo es la previsión al terminar la semana.</div>`:"";
 const amounts=bs.map((a,i)=>`<div class="balance-row"><div class="person-name"><span class="avatar color-${i%4}">${E(a.name[0])}</span><div><strong>${E(a.name)}</strong><small>Objetivo ${fmt(a.share)} %</small></div></div><div class="progress"><div class="progress-track"><div style="width:${Math.min(100,a.actual)}%"></div><i style="left:${a.share}%"></i></div><small>${fmt(a.actual)} % real · ${fmt(a.target_minutes)} min objetivo</small></div><div class="balance-numbers"><strong>${a.minutes} min</strong><small>Saldo ${a.balance>0?"+":""}${fmt(a.balance)} min</small></div></div>`).join("");
 const filter=(label,value)=>`<button type="button" class="${view===value?"active":""}" data-action="calendar-filter" data-view="${attr(value)}" aria-pressed="${view===value}">${E(label)}</button>`;
 const calendarTitle=view==="mine"?"Mis tareas":view==="group"?"Calendario del grupo":"Calendario de "+(memberNames[selected]||"miembro");
 layout(header(calendarTitle,c.name+" · "+euroDate(week)+" – "+euroDate(addDays(week,6)),isAdmin(s,m)?btn("Configurar reparto","nav","secondary",'data-screen="admin"'):"")+
 `<div class="kpis"><div class="panel kpi"><span>Tiempo asignado</span><strong>${total(visible)} <small>min</small></strong><div>${fmt(total(visible)/60)} h esta semana</div></div><div class="panel kpi"><span>Turnos</span><strong>${visible.length}</strong><div>Actividades semanales</div></div><div class="panel kpi"><span>Intercambios abiertos</span><strong>${active.length}</strong>${btn("Gestionar intercambios","nav","text-btn",'data-screen="swaps"')}</div></div>
 <section class="panel calendar-panel"><div class="section-head"><div><h2>Semana del ${short(week)}</h2><span class="muted">${isCurrent?"Semana actual":""}</span></div><div class="calendar-controls">${btn("←","prev","icon-btn")}${btn("Hoy","today","secondary compact")}${btn("→","next","icon-btn")}</div></div>
 <div class="calendar-filters"><div class="segmented member-filters" role="group" aria-label="Filtrar calendario">${filter("Mi calendario","mine")}${filter("Todo el grupo","group")}${filterMembers.map(x=>filter(x.name,"member:"+x.id)).join("")}</div><div class="segmented" role="group" aria-label="Formato del calendario">${btn("Tarjetas","cards",!matrix?"active":"")}${btn("Tabla","matrix",matrix?"active":"")}</div></div>
 <div class="calendar-swap-strip"><div><strong>Intercambiar tareas</strong><p class="fine muted">${exchangeWeek?(openMine.length?"Puedes solicitar un cambio y recibir ofertas de otras semanas.":"Para cambiar una tarea, debe haber otro miembro autorizado que ya se haya unido."):"Puedes intercambiar turnos pendientes de la semana actual y las 12 siguientes."}</p></div><div class="row">${btn("Solicitar intercambio","start-request","primary compact",`data-week="${attr(exchangeWeek?week:monday())}"`)}${btn("Gestionar","nav","secondary compact",'data-screen="swaps"')}</div></div>
 ${snap.locked?'<div class="flash info week-adjustment">Esta semana contiene intercambios confirmados. Sus turnos quedan protegidos.</div>':s.compensationFrom&&week>=s.compensationFrom&&changes(snap.plan,snap.base).length?'<div class="flash info week-adjustment">Reparto ajustado automáticamente para compensar el saldo acumulado.</div>':""}
 ${startNote}${!visible.length?'<div class="empty"><h3>No hay turnos asignados</h3><p>Consulta otra semana o configura el reparto.</p></div>':matrix?table:grid}</section>
 <section class="panel">${sectionHead("Equilibrio del reparto","Minutos de esta semana y saldo acumulado previsto al terminarla.")}<div class="balance-list">${amounts}</div><p class="muted fine">Un saldo positivo son minutos de más respecto al porcentaje objetivo; uno negativo son minutos de menos. El reparto de las semanas posteriores compensa la diferencia cuando sea posible.</p></section>`);
}
function adminScreen(){
 const s=group.state,c=latest(s);
 if(!isAdmin(s,group.member)){screen="dashboard";return dashboard();}
 layout(header("Configurar reparto","Los cambios de la planificación requieren tu aprobación.",btn("↓ Exportar JSON","export"))+`
 <form id="config-form"><input type="hidden" id="config-payload"><section class="panel"><h2>Grupo</h2><label>Nombre<input id="group-name" required maxlength="100"></label></section>
 <section class="panel">${sectionHead("Miembros y porcentajes","El porcentaje se mide en minutos de trabajo.",'<button type="button" class="secondary" id="add-member">+ Miembro</button>')}<div id="member-grid" class="member-grid"></div><div id="share-total" class="share-total"></div><p class="fine muted">Los códigos de invitación aparecen después de aprobar los nuevos miembros.</p></section>
 <section class="panel">${sectionHead("Tareas recurrentes","Duración, frecuencia, personas autorizadas y restricciones.",'<div class="row"><button type="button" class="secondary" id="view-restrictions">Ver restricciones</button><button type="button" class="secondary" id="add-task">+ Tarea</button></div>')}<div id="task-grid" class="task-grid"></div></section>
 <section class="panel">${sectionHead("Asignaciones concretas","Fija opcionalmente un turno y ajusta los demás.",'<button type="button" class="secondary" id="add-pin">+ Fijar turno</button>')}<div id="pin-grid" class="member-grid"></div></section>
 <section class="panel">${sectionHead("Importar configuración","Carga un JSON para crear datos rápidamente.",'<a class="secondary compact" href="./example.json" download>↓ Ejemplo JSON</a>')}<div class="import-row"><input type="file" id="json-file" accept=".json,application/json"><button type="button" class="secondary" id="load-example" data-url="./example.json">Cargar ejemplo</button></div><label class="check-line"><input type="checkbox" id="respect-plan">Usar la planificación incluida en el JSON, si existe</label><p class="muted fine" id="import-status">No se modifica el grupo hasta aprobar.</p></section>
 <div class="sticky-actions"><div><strong>Revisar antes de aplicar</strong><small>Se mostrarán los cambios propuestos.</small></div><button class="primary" type="submit">Calcular y revisar →</button></div></form>
 <dialog id="restrictions-dialog" class="choice-dialog restrictions-dialog" aria-labelledby="restrictions-title"><div class="section-head"><div><h2 id="restrictions-title">Ver restricciones</h2><p class="muted fine">Vista semanal de todas las tareas y miembros, incluidos los cambios aún sin aprobar.</p></div><button type="button" class="secondary compact" id="close-restrictions">Cerrar</button></div><label>Miembro<select id="restrictions-filter"></select></label><div class="restriction-legend"><span><i class="restriction-mark daily">×</i> Restricción diaria</span><span><i class="restriction-mark task">×</i> Restricción de tarea</span><span><i class="restriction-mark available">✓</i> Disponible</span><span><i class="restriction-mark unauthorized">–</i> No autorizado</span><span><i class="restriction-mark inactive">·</i> No programada</span></div><div class="table-scroll" id="restrictions-table"></div></dialog>
 <dialog id="balance-dialog" class="choice-dialog" aria-labelledby="balance-title"><h2 id="balance-title">¿Conservar el saldo acumulado?</h2><p class="muted">El nuevo reparto empezará mañana. Conserva el saldo acumulado hasta hoy para compensarlo desde mañana, o empieza con cero minutos de saldo para todos. Se conservarán las tareas de hoy y los intercambios confirmados.</p><div class="stack"><button type="button" class="primary" data-balance="keep">Sí, conservar y compensar el saldo</button><button type="button" class="secondary" data-balance="reset">No, empezar con saldo cero</button><button type="button" class="text-btn" data-balance="cancel">Cancelar</button></div></dialog>`);
 mountEditor(c,{owner_id:s.owner,owner:group.member===s.owner,links:s.links,invites:s.invites},async(payload,useImported)=>guard(async()=>{
  const keepBalance=s.versions.some(v=>v.plan.length)?await chooseBalance():true;
  if(keepBalance===null)return;
  preview=await call("preview",{gid:group.id,revision:group.revision,config:payload,useImported,keepBalance,planningVersion:8});
  if(!preview.proposal.dayStart){preview=null;throw new Error("La actualización del cálculo aún se está publicando. Recarga la página y vuelve a intentarlo.");}
  screen="preview";render();
 }));
}
function chooseBalance(){
 const dialog=document.getElementById("balance-dialog");
 return new Promise(resolve=>{
  dialog.returnValue="";
  dialog.addEventListener("close",()=>resolve(dialog.returnValue==="keep"?true:dialog.returnValue==="reset"?false:null),{once:true});
  // A canceled dialog does not calculate a proposal.
  dialog.querySelectorAll("[data-balance]").forEach(b=>b.onclick=()=>dialog.close(b.dataset.balance));
  dialog.showModal();
 });
}
function previewScreen(){
 if(!preview){screen="admin";return adminScreen();}
 const p=preview.proposal,startDay=p.startDay??0,periodDays=7-startDay,old=Object.fromEntries(p.beforeStats.map(x=>[x.id,x.minutes])),base=Object.fromEntries(p.baseStats.map(x=>[x.id,x.minutes]));
 const rows=p.afterStats.map(a=>`<tr><td><strong>${E(a.name)}</strong></td><td>${old[a.id]??"—"}</td><td>${fmt(a.target_minutes)}</td><td>${base[a.id]}</td><td>${a.minutes}</td><td>${a.balance>0?"+":""}${a.balance}</td><td>${fmt(a.share)} %</td><td>${fmt(a.actual)} %</td></tr>`).join("");
 const oldDaily=Object.fromEntries(p.beforeStats.map(x=>[x.id,x.daily]));
 const dailyTable=p.afterStats.every(a=>Array.isArray(a.daily))?`<section class="panel"><h2>Distribución diaria · minutos</h2><p class="muted fine">Desde mañana hasta el domingo. Los valores anteriores aparecen entre paréntesis cuando cambian.</p><div class="table-scroll"><table><thead><tr><th>Miembro</th>${DAYS.slice(startDay).map(d=>`<th>${d.slice(0,3)}</th>`).join("")}<th>Media diaria</th><th>Total</th></tr></thead><tbody>${p.afterStats.map(a=>`<tr><td><strong>${E(a.name)}</strong></td>${a.daily.slice(startDay).map((n,j)=>{const i=startDay+j;return `<td><strong>${n}</strong>${oldDaily[a.id]?.[i]!==undefined&&oldDaily[a.id][i]!==n?` <small class="muted">(${oldDaily[a.id][i]})</small>`:""}</td>`;}).join("")}<td>${fmt(a.minutes/periodDays)}</td><td>${a.minutes}</td></tr>`).join("")}</tbody></table></div><p class="fine muted">Se prioriza el porcentaje semanal y la compensación acumulada; después se busca que cada persona tenga una carga similar cada día, incluso si los miembros tienen porcentajes distintos.</p></section>`:"";
 const diffTable=(changes,title)=>`<section class="panel"><h2>${title} (${changes.length})</h2><div class="table-scroll"><table><thead><tr><th>Día</th><th>Tarea</th><th>Turno</th><th>Antes</th><th>Después</th></tr></thead><tbody>${changes.map(c=>{const a=c.after||c.before;return `<tr><td>${DAYS[a.day]}</td><td>${E(a.name)}</td><td>${a.turn}</td><td>${c.before?E(p.oldNames[c.before.person]??c.before.person)+" · "+c.before.minutes+" min":"—"}</td><td>${c.after?E(p.newNames[c.after.person]??c.after.person)+" · "+c.after.minutes+" min":"—"}</td></tr>`;}).join("")||'<tr><td colspan="5">Sin cambios.</td></tr>'}</tbody></table></div></section>`;
 layout(header("Revisar cambios","Aplicación desde el "+euroDate(p.from)+" · Propuesta sin guardar")+`<div class="flash info">El reparto se aplica desde mañana. Las tareas de hoy y anteriores no cambian. La primera distribución incluye únicamente los turnos desde mañana hasta el domingo; las semanas posteriores se calculan completas.</div>${p.protectedUntil?`<div class="flash info">Se conservarán ${p.protectedCount} turnos de intercambios confirmados hasta la semana del ${euroDate(p.protectedUntil)}. El resto del reparto empieza mañana.</div>`:""}${p.resetBalance?`<div class="flash info">Saldo acumulado: se empezará desde cero el ${euroDate(p.from)}. El saldo histórico hasta hoy no se modifica.</div>`:'<div class="flash info">Saldo acumulado hasta hoy: se conservará y se compensará desde mañana.</div>'}${p.pendingRequests?`<div class="flash info">Se conservarán las solicitudes pendientes que sigan siendo compatibles. Si algún turno cambia, se avisará a los miembros afectados.</div>`:""}<section class="panel"><h2>Distribución propuesta</h2><div class="table-scroll"><table><thead><tr><th>Miembro</th><th>Antes</th><th>Objetivo min</th><th>Plantilla min</th><th>Desde mañana</th><th>Saldo de partida (min)</th><th>% objetivo</th><th>% real</th></tr></thead><tbody>${rows}</tbody></table></div><p class="fine muted">La compensación continúa en las semanas siguientes mientras haya diferencias que puedan reducirse.</p></section>
 ${dailyTable}
 <section class="panel"><h2>Configuración nueva</h2><p>${E(p.config.name)} · ${p.config.members.length} miembros · ${p.config.tasks.length} tareas · ${p.templateBase.length} turnos por semana.</p><div class="table-scroll"><table><thead><tr><th>Miembro</th><th>Porcentaje</th><th>Rol</th></tr></thead><tbody>${p.config.members.map(m=>`<tr><td>${E(m.name)}</td><td>${fmt(m.share)} %</td><td>${m.admin?"Administrador/a":"Miembro"}</td></tr>`).join("")}</tbody></table></div></section>
 ${diffTable(p.baseDiff,"Cambios en los turnos desde mañana")}${changes(p.plan,p.base).length?diffTable(p.diff,"Ajustes por saldo desde mañana"):""}
 <div class="sticky-actions">${btn("Cancelar / volver","nav","secondary",'data-screen="admin"')}${btn("Aprobar y aplicar","approve","primary")}</div>`);
}
function swapsScreen(){
 const s=group.state,start=monday(),end=lastExchangeWeek(),p=group.member;
 if(swapWeek<start||swapWeek>end)swapWeek=start;
 const items=s.requests.filter(r=>r.week>=start||r.offers.some(o=>offerRefs(o.give,r.week).some(ref=>ref.week>=start))).reverse();
 const first=[start,...items.map(r=>r.week),...items.flatMap(r=>r.offers.flatMap(o=>offerRefs(o.give,r.week).map(ref=>ref.week)))].sort()[0];
 const timeline=weekTimeline(s,first,end),nn=names(latest(s)),weeks=[];
 for(let w=start;w<=end;w=addDays(w,7))weeks.push(w);
 const find=(w,slot)=>timeline.get(w)?.snap.plan.find(a=>a.id===slot);
 const own=weeks.flatMap(w=>(timeline.get(w)?.snap.plan||[]).filter(a=>a.person===p&&addDays(w,a.day)>=today()).map(a=>({...a,week:w,slot:a.id})));
 const available=own.filter(a=>a.week===swapWeek&&exchangeReason(s,a,a.week,p)===""&&!pendingRequest(s,a.week,a.id));
 if(!available.some(a=>a.id===selectedSwapSlot))selectedSwapSlot="";
 const optionLabel=a=>DAYS[a.day]+" "+euroDate(addDays(a.week,a.day))+" · "+a.name+(a.turns>1?" · T"+a.turn:"")+" · "+a.minutes+" min";
 const picker=`<form id="request-form" class="exchange-form crossweek-form"><label>Semana<select id="request-week" name="week">${weeks.map(w=>`<option value="${w}" ${w===swapWeek?"selected":""}>Del ${short(w)} al ${short(addDays(w,6))}${w===start?" (actual)":""}</option>`).join("")}</select></label>${available.length?`<label>Tarea que quieres intercambiar<select name="slot" required><option value="">Selecciona un turno</option>${available.map(a=>`<option value="${attr(a.id)}" ${selectedSwapSlot===a.id?"selected":""}>${E(optionLabel(a))}</option>`).join("")}</select></label><label>Motivo (opcional)<textarea name="note" rows="2" maxlength="250" placeholder="Indica si te viene mejor otro día">${E(swapNote)}</textarea></label><button type="submit" class="primary">Publicar solicitud</button>`:`<div class="exchange-empty"><p>${!own.some(a=>a.week===swapWeek)?"No tienes tareas pendientes en esta semana.":"No tienes otras tareas pendientes intercambiables con miembros que ya se han unido."}</p><p class="fine muted">Selecciona otra semana o comprueba que haya otro miembro autorizado y vinculado.</p></div>`}</form>`;
 const blocks=items.map(r=>{
  const original=find(r.week,r.slot),a=original?{...original,week:r.week,slot:r.slot}:null;
  if(!a)return null;
  const possible=own.filter(x=>x.eligible.includes(r.requester)&&refKey(x)!==refKey({week:r.week,slot:r.slot}));
  const pending=r.status==="open"&&r.week>=start&&addDays(r.week,a.day)>=today()&&a.person===r.requester;
  const can=pending&&r.requester!==p&&a.eligible.includes(p),status=r.status==="open"?(pending?"Abierta":"Vencida"):{accepted:"Aceptada",cancelled:"Cancelada"}[r.status];
  const offers=r.offers.map(o=>{
   const refs=offerRefs(o.give,r.week),offered=refs.map(ref=>{const b=find(ref.week,ref.slot);return b?{...b,week:ref.week,slot:ref.slot}:null;}).filter(Boolean),offeredMinutes=total(offered);
   const stillPossible=offered.length===refs.length&&offered.every(b=>b.person===o.person&&b.eligible.includes(r.requester)&&addDays(b.week,b.day)>=today());
   const controls=o.status==="pending"&&pending?(p===r.requester?`<div class="row">${stillPossible?btn("Aceptar intercambio","accept","primary compact",`data-rid="${attr(r.id)}" data-oid="${attr(o.id)}"`):'<span class="fine muted">Oferta ya no compatible</span>'}${btn("Rechazar","reject","secondary compact",`data-rid="${attr(r.id)}" data-oid="${attr(o.id)}"`)}</div>`:p===o.person?btn("Retirar oferta","withdraw","secondary compact",`data-rid="${attr(r.id)}" data-oid="${attr(o.id)}"`):""):"";
   return `<div class="offer"><div class="section-head"><strong>Oferta de ${E(nn[o.person]||o.person)}</strong><span class="tag neutral">${E({pending:"Pendiente",accepted:"Aceptada",rejected:"Rechazada",withdrawn:"Retirada"}[o.status])}</span></div><p class="muted fine">A cambio ofrece ${offeredMinutes} min:</p><ul>${offered.map(b=>`<li>${E(optionLabel(b))}</li>`).join("")}</ul><p class="fine muted">Variación total para quien solicita: ${offeredMinutes-a.minutes>0?"+":""}${offeredMinutes-a.minutes} min.</p>${controls}</div>`;
  }).join("");
  const ownRequest=r.requester===p,alreadyOffered=r.offers.some(o=>o.person===p&&o.status==="pending");
  const groups=weeks.map(w=>{const choices=possible.filter(b=>b.week===w);return choices.length?`<details class="offer-week" ${w===r.week?"open":""}><summary>Semana del ${euroDate(w)} · ${choices.length} tareas compatibles</summary><div class="offer-week-choices">${choices.map(b=>`<label class="check-line"><input type="checkbox" name="give" value="${attr(JSON.stringify({week:b.week,slot:b.id}))}" data-minutes="${b.minutes}">${E(optionLabel(b))}</label>`).join("")}</div></details>`:"";}).join("");
  const offerForm=can&&!alreadyOffered&&possible.length?`<form class="offer offer-form" data-rid="${attr(r.id)}"><h3>Proponer intercambio</h3><p class="muted">Marca una o varias de tus tareas, de la misma semana o de otras semanas. Se respetan las personas autorizadas.</p><div class="offer-choices crossweek-choices">${groups}</div><div class="offer-total" aria-live="polite">0 tareas seleccionadas · 0 min</div><button type="submit" class="primary compact">Enviar oferta</button></form>`:can&&!possible.length&&!alreadyOffered?'<p class="muted">No tienes turnos compatibles para ofrecer.</p>':pending&&!ownRequest&&!a.eligible.includes(p)?'<p class="muted fine">No estás autorizado para realizar esta tarea.</p>':"";
  return {mine:ownRequest,html:`<section class="panel swap-panel" id="exchange-${attr(r.id)}"><div class="section-head"><div><span class="tag ${pending?"amber":"neutral"}">${E(status)}</span><h2>${E(a.name)}</h2><p class="muted">${E(nn[r.requester]||r.requester)} · ${DAYS[a.day]} ${euroDate(addDays(r.week,a.day))} · Turno ${a.turn} · ${a.minutes} min</p></div>${ownRequest&&r.status==="open"&&r.week>=start?btn("Cancelar petición","cancel","secondary compact",`data-rid="${attr(r.id)}"`):""}</div>${r.note?`<blockquote>${E(r.note)}</blockquote>`:""}${offers}${ownRequest&&pending&&!offers?'<p class="muted">Esperando propuestas de otros miembros.</p>':""}${offerForm}</section>`};
 }).filter(Boolean);
 const mine=blocks.filter(b=>b.mine).map(b=>b.html).join(""),others=blocks.filter(b=>!b.mine).map(b=>b.html).join("");
 layout(header("Intercambios","Turnos pendientes de la semana actual y las 12 semanas siguientes.",`<div class="row">${btn("Actualizar","refresh-swaps","secondary compact")}${btn("Mi calendario","my-calendar","secondary compact")}</div>`)+
 `<section class="panel" id="new-exchange"><h2>Solicitar intercambio</h2><p class="muted fine">Los demás miembros podrán ofrecerte una o varias de sus tareas de cualquier semana disponible.</p>${picker}</section>
 <section class="exchange-section"><h2>Mis solicitudes</h2>${mine||'<div class="panel empty"><p>No tienes solicitudes pendientes o recientes.</p></div>'}</section>
 <section class="exchange-section"><h2>Solicitudes de otros miembros</h2>${others||'<div class="panel empty"><p>No hay solicitudes de otros miembros.</p></div>'}</section>`);
}
function noticesScreen(){const a=group.state.notifications.slice().reverse();layout(header("Avisos","Solicitudes, ofertas y cambios de planificación.",btn("Marcar como leídos","read-notices"))+`<section class="panel notice-list">${a.map(n=>`<div class="notice ${n.read?"":"unread"}"><span class="tile-icon">♧</span><div><strong>${E(n.text)}</strong><small>${E(n.date)}</small></div></div>`).join("")||'<div class="empty"><h2>No tienes avisos</h2></div>'}</section>`);}
function settingsScreen(){
 const s=group.state,c=latest(s),admin=isAdmin(s,group.member);
 const editable=c.members.filter(m=>admin||m.id===group.member);
 layout(header("Ajustes del grupo",c.name)+`<section class="panel">${sectionHead(admin?"Nombres de los miembros":"Mi nombre","El cambio se aplica a los calendarios, repartos, intercambios y avisos del grupo sin recalcular las tareas.")}
 <div class="member-grid">${editable.map(m=>`<form class="rename-form" data-member="${attr(m.id)}"><label>${m.id===group.member?"Tu nombre":"Nombre del miembro"}<input name="name" required maxlength="60" value="${attr(m.name)}"></label><button class="secondary" type="submit">Guardar nombre</button></form>`).join("")}</div></section>
 <section class="panel danger-zone"><h2>Eliminar grupo</h2><p>Esta acción elimina el grupo para todos sus miembros, junto con todas las tareas, planificaciones, saldos, intercambios, invitaciones y avisos. No se puede deshacer desde la aplicación.</p>${btn("Eliminar grupo definitivamente","delete-group","danger-btn")}</section>`);
}
function render(){if(!activeUser)return authScreen();if(!group||screen==="groups")return groupsScreen();if(screen==="admin")return adminScreen();if(screen==="preview")return previewScreen();if(screen==="swaps")return swapsScreen();if(screen==="notices")return noticesScreen();if(screen==="settings")return settingsScreen();return dashboard();}
async function mutate(action,data={}){group=await call(action,{gid:group.id,...data});}
document.addEventListener("click",e=>{const b=e.target.closest("[data-action]");if(!b)return;const a=b.dataset.action;if(a==="toggle-auth"){const form=document.getElementById("auth-form"),reg=form.dataset.register!=="yes";form.dataset.register=reg?"yes":"no";document.getElementById("name-row").hidden=!reg;form.elements.name.required=reg;document.getElementById("auth-submit").textContent=reg?"Crear cuenta":"Iniciar sesión";b.textContent=reg?"Ya tengo cuenta":"Crear una cuenta";return;}
 guard(async()=>{
  if(a==="demo")return enterDemo();if(a==="logout")return signOut();
  if(a==="resend-confirmation"){
    const input=document.querySelector("#auth-form input[name=email]");
    if(!input?.reportValidity())return;
    authEmail=input.value.trim();
    const client=await authClient();
    const {error}=await client.auth.resend({type:"signup",email:authEmail,options:{emailRedirectTo:authRedirect()}});
    if(error)throw error;
    say("Si tu cuenta está pendiente de confirmación, recibirás un nuevo correo. Comprueba también el correo no deseado.");return render();
  }
  if(a==="groups"){await loadGroups();group=null;screen="groups";return render();}
  if(a==="open")return openGroup(b.dataset.gid);
  if(a==="nav"){if(b.dataset.screen==="swaps"&&screen==="dashboard"){swapWeek=week;selectedSwapSlot="";swapNote="";}screen=b.dataset.screen;if(screen!=="preview")preview=null;group=await call("get",{gid:group.id});return render();}
  if(["prev","next","today"].includes(a)){week=a==="today"?monday():addDays(week,a==="prev"?-7:7);return render();}
  if(a==="calendar-filter"){view=b.dataset.view;return render();}
  if(a==="mine"||a==="group"){view=a;return render();}
  if(a==="my-calendar"){view="mine";week=monday();screen="dashboard";return render();}
  if(a==="start-request"){selectedSwapSlot=b.dataset.slot||"";swapWeek=b.dataset.week||monday();swapNote="";screen="swaps";render();document.getElementById("new-exchange")?.scrollIntoView({block:"start"});return;}
  if(a==="show-request"){screen="swaps";render();document.getElementById("exchange-"+b.dataset.rid)?.scrollIntoView({block:"start"});return;}
  if(a==="refresh-swaps"){group=await call("get",{gid:group.id});return render();}
  if(a==="cards"||a==="matrix"){matrix=a==="matrix";return render();}
  if(a==="export"){const v=group.state.versions.at(-1),d={schema:1,...v.config,plan:v.plan.map(x=>({id:x.id,person:x.person}))};const url=URL.createObjectURL(new Blob([JSON.stringify(d,null,2)],{type:"application/json"})),link=document.createElement("a");link.href=url;link.download="encasa-grupo.json";link.click();setTimeout(()=>URL.revokeObjectURL(url),2000);return;}
  if(a==="delete-group"){
    if(!window.confirm('¿Eliminar definitivamente el grupo «'+latest(group.state).name+'»?\n\nSe eliminarán TODOS sus datos para TODOS los miembros: tareas, calendarios, saldos, intercambios, invitaciones, borradores y avisos. Esta acción no se puede deshacer.'))return;
    const gid=group.id;await call("delete-group",{gid,revision:group.revision,confirm:true});
    group=null;preview=null;screen="groups";groups=groups.filter(g=>g.id!==gid);say("Grupo eliminado.");render();return;
  }
  if(a==="approve"){const start=preview.proposal.from;await mutate("approve",{draftId:preview.draftId,planningVersion:8});preview=null;screen="dashboard";view="group";week=monday(start);say("Planificación aprobada.");return render();}
  
  if(["accept","reject","withdraw","cancel"].includes(a)){await mutate(a,{rid:b.dataset.rid,oid:b.dataset.oid});say(a==="accept"?"Intercambio confirmado.":"Solicitud actualizada.");return render();}
  if(a==="read-notices"){await mutate(a);return render();}
 });
});
document.addEventListener("submit",e=>{const f=e.target;if(f.id==="config-form")return;e.preventDefault();const d=new FormData(f);guard(async()=>{
 if(f.id==="auth-form"){
   authEmail=String(d.get("email")||"").trim();
   const client=await authClient();
   if(f.dataset.register==="yes"){
     const {data,error}=await client.auth.signUp({email:authEmail,password:d.get("password"),options:{data:{name:d.get("name")},emailRedirectTo:authRedirect()}});
     if(error)throw error;
     if(!data.session){say("Comprueba tu correo para confirmar la cuenta antes de iniciar sesión. Revisa también el correo no deseado.");return render();}
     await openSession(data.session);
   }else{
     const {data,error}=await client.auth.signInWithPassword({email:authEmail,password:d.get("password")});
     if(error)throw error;
     await openSession(data.session);
   }
   return render();
 }
 if(f.id==="create-form"){group=await call("create",{name:d.get("name")});screen="admin";return render();}
 if(f.id==="join-form"){group=await call("join",{code:d.get("code")});screen="dashboard";week=monday();return render();}
 if(f.classList.contains("rename-form")){
   await mutate("rename-member",{member:f.dataset.member,name:d.get("name"),revision:group.revision});say("Nombre actualizado en todo el grupo.");return render();
 }
 if(f.id==="request-form"){
   const slot=String(d.get("slot")||"");if(!slot)throw new Error("Selecciona una tarea.");
   await mutate("request",{week:String(d.get("week")),slot,note:d.get("note")});selectedSwapSlot="";swapNote="";say("Solicitud publicada. Los miembros autorizados han recibido un aviso.");return render();
 }
 if(f.classList.contains("offer-form")){
   const give=d.getAll("give").map(x=>JSON.parse(x));if(!give.length)throw new Error("Selecciona al menos una tarea para ofrecer.");
   await mutate("offer",{rid:f.dataset.rid,give});say("Oferta enviada. La persona solicitante debe aceptarla.");return render();
 }
 });});
document.addEventListener("change",e=>{
 if(e.target.id==="request-week"){swapNote=document.querySelector("#request-form textarea")?.value||"";swapWeek=e.target.value;selectedSwapSlot="";return render();}
 if(e.target.matches('.offer-form input[name="give"]')){const form=e.target.closest(".offer-form"),chosen=[...form.querySelectorAll('input[name="give"]:checked')];form.querySelector(".offer-total").textContent=chosen.length+" tareas seleccionadas · "+chosen.reduce((n,x)=>n+Number(x.dataset.minutes),0)+" min";return;}
 if(e.target.id!=="demo-user")return;swapNote="";selectedSwapSlot="";guard(async()=>{activeUser=demoUsers.find(u=>u.id===e.target.value);await loadGroups();if(group&&groups.some(g=>g.id===group.id)){group=await call("get",{gid:group.id});if(!isAdmin(group.state,group.member)&&["admin","preview"].includes(screen))screen="dashboard";}else{group=null;screen="groups";}preview=null;render();});});
setInterval(async()=>{
 if(!group||busy||!activeUser)return;
 const gid=group.id;
 try{
  const fresh=await call("get",{gid});if(group?.id!==gid||busy)return;
  const node=document.getElementById("notice-count");if(node){const n=fresh.state.notifications.filter(x=>!x.read).length;node.textContent=n;node.hidden=!n;}
  // Do not discard unsaved configurations or forms; revision checks prevent
  // a stale editor from overwriting a rename or another member's changes.
  if(fresh.revision!==group.revision&&["dashboard","notices","settings","swaps"].includes(screen)&&!document.activeElement?.matches("input,textarea,select")&&!(screen==="swaps"&&(document.querySelector('.offer-form input:checked')||document.querySelector("#request-form textarea")?.value||document.querySelector("#request-form select[name=slot]")?.value))){group=fresh;render();}
 }catch(e){
  if(group?.id===gid&&!busy&&[403,404].includes(e.status)){group=null;preview=null;screen="groups";groups=groups.filter(g=>g.id!==gid);say("El grupo ya no está disponible.","info");render();}
 }
},30000);
(async()=>{
  try{
    const hash=new URLSearchParams(location.hash.slice(1)),query=new URLSearchParams(location.search);
    const authReturn=hash.has("access_token")||hash.has("error")||hash.has("error_code")||query.has("code")||query.has("error");
    if(authReturn)sessionStorage.removeItem("encasa-demo");
    if(!authReturn&&sessionStorage.getItem("encasa-demo")==="yes")return await enterDemo();
    if(ready){
      const client=await authClient();
      const {data,error}=await client.auth.getSession();
      if(error)throw error;
      if(data.session)await openSession(data.session);
      else if(authReturn&&(hash.has("error")||hash.has("error_code")||query.has("error")))
        throw new Error("El enlace de confirmación no se pudo validar. Solicita un nuevo correo.");
    }
    render();
  }catch(e){activeUser=null;err(e);}
})();
