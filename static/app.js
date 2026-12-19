"use strict";
document.addEventListener("DOMContentLoaded", () => {
  const count = document.querySelector("[data-count-url]");
  if (count) {
    const refresh = async () => {
      try {
        const r = await fetch(count.dataset.countUrl, {credentials:"same-origin",cache:"no-store"});
        if (r.ok) {
          const data = await r.json();
          count.textContent = data.count;
          count.hidden = !data.count;
        }
      } catch (_) { /* La aplicación sigue funcionando sin conexión temporal. */ }
    };
    setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
  }
  const form = document.getElementById("config-form");
  if (!form) return;
  const meta = JSON.parse(document.getElementById("admin-meta").textContent);
  let config = JSON.parse(document.getElementById("initial-config").textContent);
  config.pins = config.pins || {};
  let importedPlan = null;
  let importOriginalConfig = "";
  const dayNames = ["L","M","X","J","V","S","D"];
  const daysFull = ["Lunes","Martes","Miércoles","Jueves","Viernes","Sábado","Domingo"];
  const el = (id) => document.getElementById(id);
  const make = (tag, cls, content) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (content !== undefined) n.textContent = content;
    return n;
  };
  const id = prefix => prefix + "_" + (globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2));
  function input(label, value, type, change, attrs={}) {
    const wrap = make("label", "", label);
    const field = make("input");
    field.type = type; field.value = value;
    Object.entries(attrs).forEach(([k,v])=>field.setAttribute(k,v));
    field.addEventListener("input",()=>change(type==="number"?Number(field.value):field.value));
    wrap.append(field);
    return wrap;
  }
  function check(text, checked, action, disabled=false) {
    const wrap=make("label","check-line");
    const box=make("input"); box.type="checkbox"; box.checked=checked; box.disabled=disabled;
    box.addEventListener("change",()=>action(box.checked));
    wrap.append(box,make("span","",text));
    return wrap;
  }
  function btn(text, action, cls="delete-btn", disabled=false) {
    const b=make("button", cls, text); b.type="button"; b.disabled=disabled;
    b.addEventListener("click",action); return b;
  }
  function shareTotal() {
    const total = config.members.reduce((s,m)=>s+Number(m.share),0);
    el("share-total").textContent="Total: "+total.toFixed(2).replace(/\.00$/,"")+" % de 100 %";
    el("share-total").classList.toggle("invalid",Math.abs(total-100)>0.00001);
  }
  function members() {
    const grid=el("member-grid"); grid.replaceChildren();
    config.members.forEach(m => {
      const row=make("div","member-row");
      row.append(input("Nombre",m.name,"text",v=>{m.name=v;tasks();pins();},{required:"",maxlength:60}),
        input("% de trabajo",m.share,"number",v=>{m.share=v;shareTotal();},{min:0,max:100,step:0.01,required:""}));
      row.append(check(m.id===meta.owner_id?"Propietario/a":"Administrador/a",m.admin||m.id===meta.owner_id,v=>m.admin=v,!meta.owner||m.id===meta.owner_id));
      row.append(btn("Quitar",()=>{
        config.members=config.members.filter(x=>x.id!==m.id);
        config.tasks.forEach(t=>t.eligible=t.eligible.filter(x=>x!==m.id));
        render();
      },"delete-btn",m.id===meta.owner_id||Object.hasOwn(meta.links,m.id)));
      const invite=make("div","invite");
      if(Object.hasOwn(meta.links,m.id)) invite.append(make("span","","● Cuenta vinculada"));
      else if(meta.invites[m.id]){
        invite.append(make("span","","Invitación:"),make("code","",meta.invites[m.id]),btn("Copiar",async()=>{
          try{ await navigator.clipboard.writeText(meta.invites[m.id]); el("import-status").textContent="Código copiado."; }
          catch(_){ el("import-status").textContent="Selecciona y copia el código manualmente."; }
        },"small-btn"));
      }else invite.append(make("span","","Invitación disponible después de aprobar."));
      row.append(invite); grid.append(row);
    });
    shareTotal();
  }
  function tasks(){
    const grid=el("task-grid");grid.replaceChildren();
    if(!config.tasks.length){grid.append(make("div","empty","Añade tu primera tarea o carga el ejemplo."));return;}
    config.tasks.forEach(t=>{
      const row=make("div","task-edit");const fields=make("div","task-fields");
      fields.append(input("Tarea",t.name,"text",v=>{t.name=v;pins();},{required:"",maxlength:100}),
        input("Minutos",t.minutes,"number",v=>t.minutes=v,{min:1,max:1440,required:""}));
      const freqWrap=make("label","","Frecuencia");
      const select=make("select");
      [["daily","Diaria"],["weekly","Semanal"]].forEach(([v,l])=>{const o=make("option","",l);o.value=v;select.append(o);});
      select.value=t.frequency;select.addEventListener("change",()=>{t.frequency=select.value;t.times=1;t.days=t.frequency==="daily"?[0,1,2,3,4,5,6]:[0];tasks();pins();});freqWrap.append(select);fields.append(freqWrap);
      if(t.frequency==="daily")fields.append(input("Veces al día",t.times,"number",v=>{t.times=v;pins();},{min:1,max:6,required:""}));
      else fields.append(make("div","field-label",t.days.length+" días/semana"));
      fields.append(btn("Quitar",()=>{config.tasks=config.tasks.filter(x=>x.id!==t.id);tasks();pins();}));row.append(fields);
      if(t.frequency==="weekly"){
        const node=make("div");node.append(make("div","field-label","Días de la semana"));const chips=make("div","chips");
        dayNames.forEach((d,i)=>{const chip=check(d,t.days.includes(i),v=>{t.days=v?[...t.days,i].sort((a,b)=>a-b):t.days.filter(x=>x!==i);tasks();pins();});chip.title=daysFull[i];chips.append(chip);});node.append(chips);row.append(node);
      }
      const node=make("div");node.append(make("div","field-label","Quién puede realizarla"));const chips=make("div","chips");
      config.members.forEach(m=>chips.append(check(m.name||"Sin nombre",t.eligible.includes(m.id),v=>{t.eligible=v?[...t.eligible,m.id]:t.eligible.filter(x=>x!==m.id);pins();})));
      node.append(chips);row.append(node);grid.append(row);
    });
  }
  function allSlots(){
    const out=[];
    for(const t of config.tasks){
      for(const d of t.days||[]){
        for(let n=1;n<=(t.frequency==="daily"?Math.min(6,t.times||1):1);n++){
          out.push({id:t.id+":"+d+":"+n, label:(t.name||"Tarea sin nombre")+" · "+daysFull[d]+" · T"+n, eligible:t.eligible});
        }
      }
    }
    return out;
  }
  function selectField(label, options, value, onChange){
    const wrap=make("label","",label), select=make("select");
    options.forEach(([v,l])=>{const o=make("option","",l);o.value=v;select.append(o);});
    select.value=value;
    select.addEventListener("change",()=>onChange(select.value));
    wrap.append(select);
    return wrap;
  }
  function pins(){
    const grid=el("pin-grid"), slots=allSlots();
    grid.replaceChildren();
    for(const [sid,mid] of Object.entries(config.pins)){
      const a=slots.find(x=>x.id===sid);
      if(!a||!a.eligible.includes(mid)){
        const warning=make("div","flash error","Turno fijo no compatible: "+sid+".");
        warning.append(btn("Quitar asignación",()=>{delete config.pins[sid];pins();},"secondary compact"));
        grid.append(warning);continue;
      }
      const row=make("div","pin-row");
      row.append(selectField("Turno",slots.filter(x=>x.id===sid||!Object.hasOwn(config.pins,x.id)).map(x=>[x.id,x.label]),sid,newSid=>{
        const target=slots.find(x=>x.id===newSid);
        delete config.pins[sid]; if(target.eligible.length) config.pins[newSid]=target.eligible.includes(mid)?mid:target.eligible[0];pins();
      }),selectField("Persona",config.members.filter(m=>a.eligible.includes(m.id)).map(m=>[m.id,m.name||"Sin nombre"]),mid,newMid=>{config.pins[sid]=newMid;}),btn("Quitar",()=>{delete config.pins[sid];pins();}));
      grid.append(row);
    }
    if(!Object.keys(config.pins).length)grid.append(make("p","muted","Sin asignaciones fijas. El reparto se decide automáticamente."));
  }
  el("add-pin").addEventListener("click",()=>{
    const choice=allSlots().find(a=>a.eligible.length&&!Object.hasOwn(config.pins,a.id));
    if(choice){config.pins[choice.id]=choice.eligible[0];pins();}
    else el("pin-grid").append(make("p","muted","No hay más turnos compatibles."));
  });
  function render(){el("group-name").value=config.name;members();tasks();pins();}
  el("group-name").addEventListener("input",e=>config.name=e.target.value);
  el("add-member").addEventListener("click",()=>{config.members.push({id:id("p"),name:"",share:0,admin:false});render();});
  el("add-task").addEventListener("click",()=>{config.tasks.push({id:id("t"),name:"",minutes:10,frequency:"daily",times:1,days:[0,1,2,3,4,5,6],eligible:config.members.map(m=>m.id)});tasks();pins();});
  function importJSON(raw){
    if(!raw||typeof raw.name!=="string"||!Array.isArray(raw.members)||!Array.isArray(raw.tasks))throw new Error("Se requiere name, members y tasks.");
    if(raw.members.length>24||raw.tasks.length>100)throw new Error("Demasiados miembros o tareas.");
    const next={name:raw.name,members:raw.members.map(m=>({id:String(m.id),name:String(m.name??""),share:Number(m.share),admin:m.admin===true})),
      tasks:raw.tasks.map(t=>({id:String(t.id),name:String(t.name??""),minutes:Number(t.minutes),frequency:t.frequency,times:Number(t.times??1),days:t.frequency==="daily"?[0,1,2,3,4,5,6]:Array.isArray(t.days)?t.days:[],eligible:Array.isArray(t.eligible)?t.eligible:[]}))};
    const linked=Object.keys(meta.links);
    if(linked.some(x=>!next.members.some(m=>m.id===x)))throw new Error("El JSON debe conservar los identificadores de los miembros vinculados.");
    next.pins=raw.pins && typeof raw.pins==="object"&&!Array.isArray(raw.pins)?raw.pins:{};
    config=next;importedPlan=Array.isArray(raw.plan)?raw.plan:null;importOriginalConfig=JSON.stringify(config);
    el("respect-plan").checked=!!importedPlan;
    el("import-status").textContent="Configuración cargada. Revisa los datos y calcula la propuesta.";
    render();
  }
  el("json-file").addEventListener("change",async e=>{
    try{const file=e.target.files[0];if(!file)return;if(file.size>1000000)throw new Error("El JSON supera 1 MB.");importJSON(JSON.parse(await file.text()));}
    catch(err){el("import-status").textContent="No se pudo importar: "+err.message;}
  });
  el("load-example").addEventListener("click",async e=>{
    try{const res=await fetch(e.target.dataset.url,{credentials:"same-origin"});if(!res.ok)throw new Error("No disponible.");importJSON(await res.json());}
    catch(err){el("import-status").textContent="No se pudo cargar: "+err.message;}
  });
  form.addEventListener("submit",e=>{
    if(Math.abs(config.members.reduce((sum,m)=>sum+m.share,0)-100)>0.00001){e.preventDefault();el("share-total").scrollIntoView({block:"center"});el("share-total").textContent="Los porcentajes deben sumar 100 %.";return;}
    const payload={...config};
    if(el("respect-plan").checked&&importedPlan){
      if(JSON.stringify(config)!==importOriginalConfig&&!window.confirm("Has editado los datos importados. ¿Intentar conservar la planificación del JSON?")){e.preventDefault();return;}
      payload.plan=importedPlan;el("use-import-plan").value="yes";
    }else el("use-import-plan").value="no";
    el("config-payload").value=JSON.stringify(payload);
  });
  render();
});
