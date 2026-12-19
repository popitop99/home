"""Aplicación web multiusuario. SQLite nunca se expone al navegador."""
from __future__ import annotations
import copy
import hmac
import json
import os
import secrets
import sqlite3
from datetime import date, timedelta
from pathlib import Path
from functools import wraps
from flask import Flask, abort, flash, g, jsonify, redirect, render_template, request, session, url_for, Response
from werkzeug.security import generate_password_hash, check_password_hash
from planner import (DAYS, allocate, balances, changes, initial_state, monday, next_week, targets,
                     today, totals, validate_config, validate_plan, week_view, clean_text)

app = Flask(__name__, instance_relative_config=True)
Path(app.instance_path).mkdir(parents=True, exist_ok=True)
secret_path = Path(app.instance_path) / "secret"
secret = os.environ.get("SECRET_KEY")
if not secret:
    try:
        # Atomic creation for concurrent workers.
        with secret_path.open("x") as f:
            os.chmod(secret_path, 0o600)
            f.write(secrets.token_hex(32))
    except FileExistsError:
        pass
    secret = secret_path.read_text().strip()
app.config.update(
    SECRET_KEY=secret, DATABASE=os.environ.get("HOME_DB", str(Path(app.instance_path) / "home.sqlite3")),
    SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=os.environ.get("HTTPS_ONLY", "0") == "1", MAX_CONTENT_LENGTH=1_000_000,
)

def db():
    if "db" not in g:
        g.db = sqlite3.connect(app.config["DATABASE"], timeout=15)
        g.db.row_factory = sqlite3.Row
        g.db.execute("PRAGMA foreign_keys=ON")
        g.db.execute("PRAGMA busy_timeout=15000")
    return g.db

def init_db():
    c = db()
    c.execute("PRAGMA journal_mode=WAL")
    c.executescript("""
    CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, name TEXT NOT NULL, password TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS groups(id TEXT PRIMARY KEY, state TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS drafts(id TEXT PRIMARY KEY, gid TEXT NOT NULL REFERENCES groups(id), uid INTEGER NOT NULL REFERENCES users(id),
      revision INTEGER NOT NULL, payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS login_attempts(ip TEXT PRIMARY KEY, attempts INTEGER NOT NULL, last INTEGER NOT NULL);
    """)
    c.commit()

@app.teardown_appcontext
def close_db(exc):
    if "db" in g:
        if exc:
            g.db.rollback()
        g.db.close()

with app.app_context():
    init_db()

def uid():
    return session.get("uid")

def token():
    if "csrf" not in session:
        session["csrf"] = secrets.token_urlsafe(24)
    return session["csrf"]

app.jinja_env.globals.update(csrf_token=token, DAYS=DAYS, monday=monday, next_week=next_week)

@app.before_request
def protect():
    if request.method == "POST":
        sent = request.form.get("csrf", "") or request.headers.get("X-CSRF-Token", "")
        if not hmac.compare_digest(str(session.get("csrf", "")), str(sent)) or not sent:
            abort(400, "La sesión ha caducado. Recarga la página.")
    g.user = db().execute("SELECT id, username, name FROM users WHERE id=?", (uid(),)).fetchone() if uid() else None

@app.after_request
def headers(response):
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "same-origin"
    if not request.path.startswith("/static/"):
        response.headers["Cache-Control"] = "no-store"
    return response

def login_required(f):
    @wraps(f)
    def inner(*args, **kwargs):
        if not g.user:
            return redirect(url_for("login"))
        return f(*args, **kwargs)
    return inner

def transactional(f):
    @wraps(f)
    def inner(*args, **kwargs):
        c = db()
        c.execute("BEGIN IMMEDIATE")
        try:
            result = f(*args, **kwargs)
            c.commit()
            return result
        except ValueError as exc:
            c.rollback()
            flash(str(exc), "error")
            gid = kwargs.get("gid")
            return redirect(url_for("dashboard", gid=gid) if gid else url_for("groups"))
        except BaseException:
            c.rollback()
            raise
    return inner

def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))

def load_group(gid):
    row = db().execute("SELECT * FROM groups WHERE id=?", (gid,)).fetchone()
    if not row:
        abort(404)
    s = json.loads(row["state"])
    member = next((p for p, account in s["links"].items() if account == uid()), None)
    if not member:
        abort(403)
    return s, row["revision"], member

def latest(state):
    return state["versions"][-1]["config"]

def admin(state, member):
    return member == state["owner"] or any(m["id"] == member and m["admin"] for m in latest(state)["members"])

def require_admin(state, member):
    if not admin(state, member):
        abort(403)

def save_group(gid, state, revision):
    cur = db().execute("UPDATE groups SET state=?,revision=revision+1 WHERE id=? AND revision=?", (encode(state), gid, revision))
    if cur.rowcount != 1:
        raise ValueError("El grupo ha cambiado. Recarga e inténtalo de nuevo.")

def names(config):
    return {m["id"]: m["name"] for m in config["members"]}

def notify(state, recipients, message):
    for p in set(recipients):
        if p in state["links"]:
            state["notifications"].append({"id": secrets.token_hex(10), "person": p, "text": message, "read": False, "date": today().isoformat()})

def get_groups():
    result = []
    for row in db().execute("SELECT id,state FROM groups"):
        s = json.loads(row["state"])
        member = next((p for p, account in s["links"].items() if account == uid()), None)
        if member:
            result.append({"id": row["id"], "name": latest(s)["name"], "admin": admin(s, member), "member": member})
    return result

def layout(gid, state, member, **kw):
    return {"gid":gid, "group":latest(state), "member":member, "is_admin":admin(state,member),
            "owner":member==state["owner"], "all_groups":get_groups(),
            "unread":sum(n["person"]==member and not n["read"] for n in state["notifications"]), **kw}

@app.get("/")
def index():
    return redirect(url_for("groups") if g.user else url_for("login"))

@app.route("/login", methods=["GET","POST"])
def login():
    if request.method == "POST":
        from time import time
        c = db()
        ip = request.remote_addr or "local"
        now = int(time())
        attempts = c.execute("SELECT attempts,last FROM login_attempts WHERE ip=?", (ip,)).fetchone()
        if attempts and attempts["attempts"] >= 15 and now-attempts["last"] < 900:
            flash("Demasiados intentos. Espera 15 minutos.", "error")
            return render_template("auth.html", mode="login"), 429
        user = c.execute("SELECT * FROM users WHERE username=?", (request.form.get("username","").strip().casefold(),)).fetchone()
        password = request.form.get("password","")
        if user and len(password) <= 256 and check_password_hash(user["password"], password):
            c.execute("DELETE FROM login_attempts WHERE ip=?", (ip,))
            c.commit()
            session.clear()
            session["uid"] = user["id"]
            return redirect(url_for("groups"))
        count = attempts["attempts"]+1 if attempts and now-attempts["last"]<900 else 1
        c.execute("INSERT INTO login_attempts VALUES(?,?,?) ON CONFLICT(ip) DO UPDATE SET attempts=excluded.attempts,last=excluded.last",(ip,count,now))
        c.commit()
        flash("Usuario o contraseña incorrectos.", "error")
    return render_template("auth.html", mode="login")

@app.route("/register", methods=["GET","POST"])
def register():
    if request.method == "POST":
        try:
            username = clean_text(request.form.get("username"), "Usuario", 100).casefold()
            name = clean_text(request.form.get("name"), "Nombre", 60)
            password = request.form.get("password", "")
            if not 10 <= len(password) <= 256:
                raise ValueError("Usa una contraseña de entre 10 y 256 caracteres.")
            cursor = db().execute("INSERT INTO users(username,name,password) VALUES(?,?,?)", (username,name,generate_password_hash(password)))
            db().commit()
            session.clear()
            session["uid"] = cursor.lastrowid
            return redirect(url_for("groups"))
        except sqlite3.IntegrityError:
            db().rollback()
            flash("Ese usuario ya existe.", "error")
        except ValueError as e:
            flash(str(e), "error")
    return render_template("auth.html", mode="register")

@app.post("/logout")
@login_required
def logout():
    session.clear()
    return redirect(url_for("login"))

@app.get("/groups")
@login_required
def groups():
    return render_template("groups.html", groups=get_groups())

@app.post("/groups/create")
@login_required
@transactional
def create_group():
    name=clean_text(request.form.get("name"), "Nombre del grupo")
    gid=secrets.token_urlsafe(12)
    state=initial_state(name, uid(), g.user["name"])
    db().execute("INSERT INTO groups(id,state) VALUES(?,?)",(gid,encode(state)))
    flash("Grupo creado. Añade miembros y tareas para preparar el reparto.", "success")
    return redirect(url_for("configure",gid=gid))

@app.post("/groups/join")
@login_required
@transactional
def join():
    code = request.form.get("code","").strip()
    if not code:
        raise ValueError("Introduce el código de invitación.")
    for row in db().execute("SELECT * FROM groups").fetchall():
        state=json.loads(row["state"])
        person=next((p for p,c in state["invites"].items() if c and hmac.compare_digest(c,code)),None)
        if person:
            if uid() in state["links"].values() or person in state["links"]:
                raise ValueError("La invitación ya no está disponible.")
            state["links"][person]=uid()
            del state["invites"][person]
            notify(state, [state["owner"]], f'{names(latest(state))[person]} se ha unido al grupo.')
            save_group(row["id"],state,row["revision"])
            return redirect(url_for("dashboard",gid=row["id"]))
    raise ValueError("Código de invitación no válido o ya utilizado.")

def stats(snapshot, balance=None):
    config=snapshot["config"]; plan=snapshot["plan"]
    load=totals(plan,config["members"])
    goal=targets(config)
    total=sum(load.values())
    return [{"id":m["id"],"name":m["name"],"share":m["share"],"minutes":load[m["id"]],
             "actual":100*load[m["id"]]/total if total else 0,
             "target_minutes":goal[m["id"]], "diff":load[m["id"]]-goal[m["id"]],
             "balance":(balance or {}).get(m["id"],0)} for m in config["members"]]

def chosen_week(raw):
    try:
        value=monday(raw) if raw else monday()
        if not "2020-01-01" <= value <= "2100-01-01":
            raise ValueError()
        return value
    except (ValueError,TypeError):
        raise ValueError("Fecha de semana no válida.") from None

@app.get("/g/<gid>")
@login_required
def dashboard(gid):
    state,rev,member=load_group(gid)
    try: week=chosen_week(request.args.get("week"))
    except ValueError: abort(400)
    snapshot=week_view(state,week)
    view=request.args.get("view","mine")
    if view not in ("mine","group"): view="mine"
    active=[r for r in state["requests"] if r["week"]==week and r["status"]=="open"]
    by_day=[[] for _ in DAYS]
    for a in snapshot["plan"]:
        if view=="group" or a["person"]==member:
            by_day[a["day"]].append(a)
    start=date.fromisoformat(week)
    dates=[start+timedelta(days=d) for d in range(7)]
    can_request=week==monday()
    # Mostrar saldo acumulado, incluidos intercambios confirmados de esta semana.
    saldo=balances(state,next_week())
    return render_template("dashboard.html",**layout(gid,state,member,week=week,previous=(start-timedelta(days=7)).isoformat(),
        following=(start+timedelta(days=7)).isoformat(),dates=dates,view=view,by_day=by_day,snapshot=snapshot,
        names=names(snapshot["config"]),stats=stats(snapshot,saldo),today=today(),can_request=can_request,
        active_ids={r["slot"] for r in active},total=sum(a["minutes"] for a in snapshot["plan"]),
        mine=sum(a["minutes"] for a in snapshot["plan"] if a["person"]==member),open_count=len(active)))

@app.get("/g/<gid>/admin")
@login_required
def configure(gid):
    state,rev,member=load_group(gid); require_admin(state,member)
    v=state["versions"][-1]
    return render_template("admin.html",**layout(gid,state,member,config=v["config"],links=state["links"],invites=state["invites"],
        owner_id=state["owner"],revision=rev,from_week=v["from"],sample_url=url_for("sample")))

@app.get("/example.json")
@login_required
def sample():
    return app.send_static_file("example.json")

@app.post("/g/<gid>/preview")
@login_required
@transactional
def preview(gid):
    state,rev,member=load_group(gid); require_admin(state,member)
    try:
        raw=json.loads(request.form.get("config",""))
    except json.JSONDecodeError:
        raise ValueError("JSON no válido.")
    if not isinstance(raw,dict): raise ValueError("JSON no válido.")
    imported=raw.get("plan") if request.form.get("use_import_plan")=="yes" else None
    config=validate_config(raw)
    old=latest(state)
    old_members={m["id"]:m for m in old["members"]}
    nm={m["id"]:m for m in config["members"]}
    if not set(state["links"]).issubset(nm) or state["owner"] not in nm:
        raise ValueError("No se pueden eliminar miembros que ya han vinculado su cuenta.")
    nm[state["owner"]]["admin"]=True
    if member!=state["owner"]:
        for mid,m in nm.items():
            if m["admin"] != (old_members.get(mid) or {}).get("admin",False):
                raise ValueError("Solo el creador puede nombrar o retirar administradores.")
    # El primer reparto se activa esta semana. Los siguientes empiezan el lunes siguiente.
    current=week_view(state,monday())
    effective=monday() if not current["plan"] and not any(v["plan"] for v in state["versions"]) else next_week()
    old_snapshot=week_view(state,effective)
    previous=old_snapshot["base"]
    base=validate_plan(config,imported) if imported is not None else allocate(config,previous)
    saldo=balances(state,effective)
    compensated=allocate(config,base,saldo) if any(saldo.values()) else copy.deepcopy(base)
    payload={"config":config,"base":base,"plan":compensated,"from":effective,"balance":saldo}
    draft=secrets.token_urlsafe(16)
    db().execute("DELETE FROM drafts WHERE gid=? AND uid=?",(gid,uid()))
    db().execute("INSERT INTO drafts VALUES(?,?,?,?,?)",(draft,gid,uid(),rev,encode(payload)))
    before_names=names(old_snapshot["config"])
    return render_template("preview.html",**layout(gid,state,member,draft=draft,payload=payload,old_names=before_names,
        new_names=names(config),before_stats=stats(old_snapshot),after_stats=stats({"config":config,"plan":compensated},saldo),
        base_stats=stats({"config":config,"plan":base}),diff=changes(old_snapshot["plan"],compensated),
        base_diff=changes(old_snapshot["base"],base),old_config=old))

@app.post("/g/<gid>/approve/<draft>")
@login_required
@transactional
def approve(gid,draft):
    state,rev,member=load_group(gid); require_admin(state,member)
    row=db().execute("SELECT * FROM drafts WHERE id=? AND gid=? AND uid=?",(draft,gid,uid())).fetchone()
    if not row or row["revision"]!=rev:
        raise ValueError("La propuesta ha caducado porque el grupo ha cambiado. Calcula otra.")
    p=json.loads(row["payload"]); start=p["from"]
    if start < monday():
        raise ValueError("La semana de aplicación ya ha pasado. Vuelve a calcular.")
    state["versions"]=[v for v in state["versions"] if v["from"]<start]+[{"from":start,"config":p["config"],"plan":p["base"]}]
    state["weeks"]={w:s for w,s in state["weeks"].items() if w<start}
    if p["plan"]!=p["base"]:
        state["weeks"][start]={"config":p["config"],"base":p["base"],"plan":p["plan"]}
    for m in p["config"]["members"]:
        mid=m["id"]
        if mid not in state["links"] and mid not in state["invites"]:
            state["invites"][mid]=secrets.token_urlsafe(16)
    state["invites"]={mid:code for mid,code in state["invites"].items() if mid in names(p["config"]) and mid not in state["links"]}
    for r in state["requests"]:
        if r["week"]>=start and r["status"]=="open": r["status"]="cancelled"
    notify(state,state["links"],f"El administrador ha aprobado una nueva planificación desde el {start}.")
    save_group(gid,state,rev)
    db().execute("DELETE FROM drafts WHERE gid=?",(gid,))
    flash("Cambios aprobados. La planificación ya está disponible.", "success")
    return redirect(url_for("dashboard",gid=gid,week=start,view="group"))

@app.get("/g/<gid>/export.json")
@login_required
def export(gid):
    state,_,member=load_group(gid); require_admin(state,member)
    v=state["versions"][-1]
    obj={"schema":1,**v["config"],"plan":[{"id":a["id"],"person":a["person"]} for a in v["plan"]]}
    return Response(json.dumps(obj,ensure_ascii=False,indent=2),mimetype="application/json",
                    headers={"Content-Disposition":"attachment; filename=home-grupo.json"})

def slotmap(snapshot):
    return {a["id"]:a for a in snapshot["plan"]}

def is_available(a, week):
    return date.fromisoformat(week)+timedelta(days=a["day"])>=today()

def find_request(state,rid):
    r=next((r for r in state["requests"] if r["id"]==rid),None)
    if not r: abort(404)
    return r

def open_request(state,rid):
    r=find_request(state,rid)
    if r["status"]!="open" or r["week"]!=monday():
        raise ValueError("Esta solicitud ya no está disponible.")
    return r

@app.post("/g/<gid>/request")
@login_required
@transactional
def request_swap(gid):
    state,rev,member=load_group(gid)
    week=monday(); snapshot=week_view(state,week)
    slot=slotmap(snapshot).get(request.form.get("slot"))
    if not slot or slot["person"]!=member or not is_available(slot,week):
        raise ValueError("Solo puedes solicitar cambios de tus tareas pendientes de esta semana.")
    if any(r["week"]==week and r["slot"]==slot["id"] and r["status"]=="open" for r in state["requests"]):
        raise ValueError("Ya existe una petición para este turno.")
    recipients=[p for p in slot["eligible"] if p!=member and p in state["links"]]
    if not recipients:
        raise ValueError("Ningún otro miembro vinculado puede realizar este turno.")
    r={"id":secrets.token_hex(10),"week":week,"slot":slot["id"],"requester":member,"status":"open",
       "note":request.form.get("note","").strip()[:250],"offers":[]}
    state["requests"].append(r)
    notify(state,recipients,f'{names(snapshot["config"])[member]} solicita cambiar «{slot["name"]}» ({DAYS[slot["day"]]}).')
    save_group(gid,state,rev)
    flash("Solicitud enviada al grupo.", "success")
    return redirect(url_for("swaps",gid=gid))

@app.get("/g/<gid>/swaps")
@login_required
def swaps(gid):
    state,_,member=load_group(gid)
    week=monday(); snapshot=week_view(state,week); slots=slotmap(snapshot)
    own=[a for a in snapshot["plan"] if a["person"]==member and is_available(a,week)]
    items=[]
    for r in reversed(state["requests"]):
        if r["week"]!=week or r["slot"] not in slots: continue
        a=slots[r["slot"]]
        possible=[x for x in own if r["requester"] in x["eligible"] and x["id"]!=a["id"]]
        can_offer=r["status"]=="open" and is_available(a,week) and a["person"]==r["requester"] and member!=r["requester"] and member in a["eligible"]
        offers=[{**o,"tasks":[slots.get(x) for x in o["give"] if x in slots]} for o in r["offers"] if member in (r["requester"],o["person"])]
        items.append({"r":r,"a":a,"possible":possible,"can_offer":can_offer,"offers":offers})
    return render_template("swaps.html",**layout(gid,state,member,items=items,names=names(snapshot["config"])))

def check_offer(state,r,person,give):
    snapshot=week_view(state,r["week"]); slots=slotmap(snapshot); a=slots.get(r["slot"])
    requester=r["requester"]
    if not a or a["person"]!=requester or person==requester or person not in a["eligible"] or not is_available(a,r["week"]):
        raise ValueError("La tarea solicitada ha cambiado o ya ha pasado.")
    if not give or len(give)!=len(set(give)) or any(x not in slots or x==a["id"] for x in give):
        raise ValueError("Selecciona una o varias tareas propias para intercambiar.")
    for x in give:
        b=slots[x]
        if b["person"]!=person or requester not in b["eligible"] or not is_available(b,r["week"]):
            raise ValueError("Alguna tarea ofrecida ha cambiado o el otro miembro no puede hacerla.")
    return snapshot,a,[slots[x] for x in give]

@app.post("/g/<gid>/offer/<rid>")
@login_required
@transactional
def offer(gid,rid):
    state,rev,member=load_group(gid); r=open_request(state,rid)
    give=request.form.getlist("give")
    snapshot,a,other=check_offer(state,r,member,give)
    if any(o["person"]==member and o["status"]=="pending" for o in r["offers"]):
        raise ValueError("Ya tienes una oferta pendiente para esta solicitud.")
    r["offers"].append({"id":secrets.token_hex(10),"person":member,"give":give,"status":"pending"})
    notify(state,[r["requester"]],f'{names(snapshot["config"])[member]} ha propuesto un intercambio para «{a["name"]}».')
    save_group(gid,state,rev)
    flash("Oferta enviada; el solicitante debe aceptarla.", "success")
    return redirect(url_for("swaps",gid=gid))

@app.post("/g/<gid>/offer/<rid>/<oid>/<action>")
@login_required
@transactional
def resolve_offer(gid,rid,oid,action):
    state,rev,member=load_group(gid); r=open_request(state,rid)
    o=next((o for o in r["offers"] if o["id"]==oid),None)
    if not o or o["status"]!="pending": raise ValueError("La oferta ya no está pendiente.")
    if action=="withdraw":
        if o["person"]!=member: abort(403)
        o["status"]="withdrawn"
        notify(state,[r["requester"]],"Se ha retirado una oferta de intercambio.")
    elif action in ("accept","reject"):
        if r["requester"]!=member: abort(403)
        if action=="reject":
            o["status"]="rejected"; notify(state,[o["person"]],"Tu oferta de intercambio se ha rechazado.")
        else:
            snapshot,a,other=check_offer(state,r,o["person"],o["give"])
            a["person"]=o["person"]
            for b in other: b["person"]=member
            state["weeks"][r["week"]]=snapshot
            r["status"]="accepted"; o["status"]="accepted"
            affected={a["id"],*o["give"]}
            for other_r in state["requests"]:
                if other_r["week"]==r["week"] and other_r["status"]=="open" and other_r["slot"] in affected:
                    other_r["status"]="cancelled"
                    notify(state,[other_r["requester"]],"Una solicitud se ha cerrado porque su tarea cambió de persona.")
            for offer_ in r["offers"]:
                if offer_["status"]=="pending": offer_["status"]="rejected"
            notify(state,[o["person"],member],f'Intercambio confirmado. Se actualiza la semana {r["week"]}.')
            flash("Intercambio confirmado. Los minutos se reflejan en el saldo.", "success")
    else: abort(404)
    save_group(gid,state,rev)
    return redirect(url_for("swaps",gid=gid))

@app.post("/g/<gid>/cancel/<rid>")
@login_required
@transactional
def cancel_request(gid,rid):
    state,rev,member=load_group(gid); r=open_request(state,rid)
    if r["requester"]!=member: abort(403)
    r["status"]="cancelled"
    notify(state,[o["person"] for o in r["offers"] if o["status"]=="pending"],"Se ha cancelado una solicitud de intercambio.")
    save_group(gid,state,rev)
    return redirect(url_for("swaps",gid=gid))

@app.get("/g/<gid>/notifications")
@login_required
def notifications(gid):
    state,_,member=load_group(gid)
    return render_template("notifications.html",**layout(gid,state,member,items=[n for n in reversed(state["notifications"]) if n["person"]==member]))

@app.get("/g/<gid>/notification-count")
@login_required
def count_notifications(gid):
    state,_,member=load_group(gid)
    return jsonify(count=sum(n["person"]==member and not n["read"] for n in state["notifications"]))

@app.post("/g/<gid>/notifications/read")
@login_required
@transactional
def mark_read(gid):
    state,rev,member=load_group(gid)
    for n in state["notifications"]:
        if n["person"]==member: n["read"]=True
    save_group(gid,state,rev)
    return redirect(url_for("notifications",gid=gid))

@app.errorhandler(400)
@app.errorhandler(403)
@app.errorhandler(404)
def error(e):
    return render_template("error.html",code=e.code,message=e.description),e.code

if __name__=="__main__":
    app.run(host="127.0.0.1",port=int(os.environ.get("PORT","5000")),debug=False)
