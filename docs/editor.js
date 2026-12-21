import { eligibleForDay, restrictionSource } from "./domain.mjs?v=8";

export function mountEditor(initial,meta,onPreview){
  const form = document.getElementById("config-form");
  if (!form) return;
  let config = structuredClone(initial);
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
  const toggleDay=(days,day,checked)=>checked?[...new Set([...days,day])].sort((a,b)=>a-b):days.filter(d=>d!==day);
  function dayChecks(days,action,automatic=[]){
    const chips=make("div","chips restriction-days");
    dayNames.forEach((d,i)=>{
      const inherited=automatic.includes(i);
      const chip=check(d,inherited||days.includes(i),v=>action(i,v),inherited);
      chip.title=daysFull[i]+(inherited?" · Restricción diaria"+(days.includes(i)?" y específica":""):"");
      chip.querySelector("input").setAttribute("aria-label",chip.title);
      if(inherited)chip.classList.add("inherited-day");
      chips.append(chip);
    });
    return chips;
  }
  function taskRestrictions(t){
    const section=make("div","restriction-section");
    section.append(make("h3","","Restricciones"),make("p","fine muted","Marca los días en que un miembro no puede realizar esta tarea."));
    const rows=make("div","restriction-rows");
    const rules=t.restrictions??{};
    const select=make("select");select.setAttribute("aria-label","Miembro al que se añade una restricción");
    const placeholder=make("option","","Seleccionar miembro…");placeholder.value="";select.append(placeholder);
    for(const m of config.members){
      const inherited=m.restrictedDays??[];
      if(!Object.hasOwn(rules,m.id)&&!inherited.length){
        const option=make("option","",m.name||"Sin nombre");option.value=m.id;select.append(option);continue;
      }
      const manual=rules[m.id]??[],line=make("div","restriction-line");
      const name=make("div","restriction-person",m.name||"Sin nombre");
      if(inherited.length)name.append(make("small","muted","Incluye restricciones diarias"));
      line.append(name,dayChecks(manual,(day,v)=>{t.restrictions=rules;rules[m.id]=toggleDay(rules[m.id]??[],day,v);pins();},inherited));
      if(Object.hasOwn(rules,m.id))line.append(btn(inherited.length?"Quitar específicas":"Quitar",()=>{
        delete rules[m.id];section.replaceWith(taskRestrictions(t));pins();
      },"delete-btn"));
      rows.append(line);
    }
    if(!rows.children.length)rows.append(make("p","fine muted","Sin restricciones."));
    const add=btn("+ Añadir miembro",()=>{
      if(!select.value)return;
      t.restrictions=rules;rules[select.value]=[];section.replaceWith(taskRestrictions(t));pins();
    },"secondary compact",true);
    select.disabled=select.options.length===1;
    select.addEventListener("change",()=>add.disabled=!select.value);
    const controls=make("div","restriction-add");controls.append(select,add);
    section.append(rows,controls);
    return section;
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
        config.tasks.forEach(t=>{t.eligible=t.eligible.filter(x=>x!==m.id);if(t.restrictions)delete t.restrictions[m.id];});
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
      row.append(invite);
      const daily=make("div","member-daily restriction-section");
      daily.append(make("h3","","Restricciones diarias"),make("p","fine muted","No asignar ninguna tarea en los días marcados."),
        dayChecks(m.restrictedDays??[],(day,v)=>{m.restrictedDays=toggleDay(m.restrictedDays??[],day,v);tasks();pins();}));
      row.append(daily);grid.append(row);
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
      node.append(chips);row.append(node,taskRestrictions(t));grid.append(row);
    });
  }
  function allSlots(){
    const out=[];
    for(const t of config.tasks){
      for(const d of t.days||[]){
        for(let n=1;n<=(t.frequency==="daily"?Math.min(6,t.times||1):1);n++){
          out.push({id:t.id+":"+d+":"+n, label:(t.name||"Tarea sin nombre")+" · "+daysFull[d]+" · T"+n, eligible:eligibleForDay(config,t,d)});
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
  const overview=el("restrictions-dialog"),filter=el("restrictions-filter");
  function overviewTable(){
    const area=el("restrictions-table");area.replaceChildren();
    const table=make("table","restrictions-table"),head=make("thead"),tr=make("tr");
    ["Miembro","Tarea",...dayNames].forEach((label,i)=>{
      const th=make("th","",label);th.scope="col";if(i>=2)th.title=daysFull[i-2];tr.append(th);
    });head.append(tr);table.append(head);
    for(const m of config.members.filter(m=>!filter.value||m.id===filter.value)){
      const body=make("tbody");
      const tasks=[null,...config.tasks];
      tasks.forEach((t,index)=>{
        const row=make("tr",index===0?"restriction-group-start":"");
        if(index===0){const th=make("th","restriction-member",m.name||"Sin nombre");th.scope="rowgroup";th.rowSpan=tasks.length;row.append(th);}
        row.append(make("td",t?"":"restriction-global",t?.name||(!t?"Todas las tareas":"Tarea sin nombre")));
        dayNames.forEach((_,day)=>{
          let state=restrictionSource(m,t,day),label,symbol;
          if(state==="daily"){label="Restricción diaria";symbol="×";}
          else if(state==="task"){label="Restricción de esta tarea";symbol="×";}
          else if(t&&!t.eligible.includes(m.id)){state="unauthorized";label="No autorizado";symbol="–";}
          else if(t&&!t.days.includes(day)){state="inactive";label="No programada";symbol="·";}
          else{state="available";label=t?"Disponible":"Sin restricción diaria";symbol="✓";}
          const td=make("td","restriction-cell");
          const mark=make("span","restriction-mark "+state,symbol);
          mark.title=daysFull[day]+" · "+label;
          mark.setAttribute("aria-label",mark.title);
          td.append(mark);row.append(td);
        });
        body.append(row);
      });
      table.append(body);
    }
    area.append(table);
  }
  el("view-restrictions").addEventListener("click",()=>{
    filter.replaceChildren();const all=make("option","","Todos los miembros");all.value="";filter.append(all);
    config.members.forEach(m=>{const o=make("option","",m.name||"Sin nombre");o.value=m.id;filter.append(o);});
    overviewTable();overview.showModal();
  });
  filter.addEventListener("change",overviewTable);
  el("close-restrictions").addEventListener("click",()=>overview.close());
  function render(){el("group-name").value=config.name;members();tasks();pins();}
  el("group-name").addEventListener("input",e=>config.name=e.target.value);
  el("add-member").addEventListener("click",()=>{config.members.push({id:id("p"),name:"",share:0,admin:false});render();});
  el("add-task").addEventListener("click",()=>{config.tasks.push({id:id("t"),name:"",minutes:10,frequency:"daily",times:1,days:[0,1,2,3,4,5,6],eligible:config.members.map(m=>m.id)});tasks();pins();});
  function importJSON(raw){
    if(!raw||typeof raw.name!=="string"||!Array.isArray(raw.members)||!Array.isArray(raw.tasks))throw new Error("Se requiere name, members y tasks.");
    if(raw.members.length>24||raw.tasks.length>100)throw new Error("Demasiados miembros o tareas.");
    const checkedDays=(v)=>{
      if(!Array.isArray(v)||v.length>7||!v.every(d=>Number.isInteger(d)&&d>=0&&d<=6))throw new Error("Días de restricción no válidos.");
      return [...new Set(v)].sort((a,b)=>a-b);
    };
    const mids=raw.members.map(m=>String(m.id));
    const checkedRules=(v)=>{
      if(!v||typeof v!=="object"||Array.isArray(v))throw new Error("Restricciones de tarea no válidas.");
      return Object.fromEntries(Object.entries(v).map(([m,days])=>{
        if(!mids.includes(m)||["__proto__","constructor","prototype"].includes(m))throw new Error("Miembro desconocido en restricciones.");
        return [m,checkedDays(days)];
      }));
    };
    const next={name:raw.name,members:raw.members.map(m=>({id:String(m.id),name:String(m.name??""),share:Number(m.share),admin:m.admin===true,...(m.restrictedDays!=null?{restrictedDays:checkedDays(m.restrictedDays)}:{})})),
      tasks:raw.tasks.map(t=>({id:String(t.id),name:String(t.name??""),minutes:Number(t.minutes),frequency:t.frequency,times:Number(t.times??1),days:t.frequency==="daily"?[0,1,2,3,4,5,6]:Array.isArray(t.days)?t.days:[],eligible:Array.isArray(t.eligible)?t.eligible:[],...(t.restrictions!=null?{restrictions:checkedRules(t.restrictions)}:{})}))};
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
  form.addEventListener("submit",async e=>{
    e.preventDefault();
    if(Math.abs(config.members.reduce((sum,m)=>sum+m.share,0)-100)>0.00001){e.preventDefault();el("share-total").scrollIntoView({block:"center"});el("share-total").textContent="Los porcentajes deben sumar 100 %.";return;}
    const payload={...config};
    if(el("respect-plan").checked&&importedPlan){
      if(JSON.stringify(config)!==importOriginalConfig&&!window.confirm("Has editado los datos importados. ¿Intentar conservar la planificación del JSON?")){e.preventDefault();return;}
      payload.plan=importedPlan;
    }
    await onPreview(payload,el("respect-plan").checked&&!!importedPlan);
  });
  render();
}
