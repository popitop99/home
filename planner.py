"""Planificación semanal y validación de datos, independientes de Flask."""
from __future__ import annotations
import copy
import math
import random
import re
from collections import defaultdict
from datetime import date, timedelta
from zoneinfo import ZoneInfo
from datetime import datetime

DAYS = ("Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo")
MAX_MEMBERS = 24
MAX_TASKS = 100
MAX_SLOTS = 500
ID = re.compile(r"^[A-Za-z0-9_-]{1,60}$")


def monday(value=None):
    if value is None:
        value = datetime.now(ZoneInfo("Europe/Madrid")).date()
    if isinstance(value, str):
        value = date.fromisoformat(value)
    return (value - timedelta(days=value.weekday())).isoformat()


def next_week(value=None):
    return (date.fromisoformat(monday(value)) + timedelta(days=7)).isoformat()


def today():
    return datetime.now(ZoneInfo("Europe/Madrid")).date()


def initial_state(name, user_id, member_name):
    config = {"name": name, "members": [{"id": "p1", "name": member_name, "share": 100, "admin": True}], "tasks": []}
    return {"owner": "p1", "links": {"p1": user_id}, "invites": {}, "versions": [{"from": monday(), "config": config, "plan": []}],
            "weeks": {}, "requests": [], "notifications": []}


def clean_text(value, name, maximum=100):
    if not isinstance(value, str) or not value.strip() or len(value.strip()) > maximum:
        raise ValueError(f"{name}: escribe entre 1 y {maximum} caracteres.")
    return value.strip()


def integer(value, label, lo, hi):
    if isinstance(value, bool):
        raise ValueError(f"{label}: número no válido.")
    try:
        n = float(value)
        if not math.isfinite(n) or n != int(n) or not lo <= n <= hi:
            raise ValueError()
        return int(n)
    except (ValueError, TypeError, OverflowError):
        raise ValueError(f"{label}: debe ser un entero entre {lo} y {hi}.") from None


def identifier(value):
    if not isinstance(value, str) or not ID.fullmatch(value):
        raise ValueError("Identificador no válido.")
    return value


def validate_config(raw):
    if not isinstance(raw, dict):
        raise ValueError("El JSON debe ser un objeto.")
    name = clean_text(raw.get("name"), "Nombre del grupo")
    members = raw.get("members")
    tasks = raw.get("tasks")
    if not isinstance(members, list) or not 1 <= len(members) <= MAX_MEMBERS:
        raise ValueError(f"El grupo debe tener entre 1 y {MAX_MEMBERS} miembros.")
    if not isinstance(tasks, list) or len(tasks) > MAX_TASKS:
        raise ValueError(f"Se admiten hasta {MAX_TASKS} tareas.")
    result = {"name": name, "members": [], "tasks": []}
    member_ids = set()
    for m in members:
        if not isinstance(m, dict):
            raise ValueError("Miembro no válido.")
        mid = identifier(m.get("id"))
        if mid in member_ids:
            raise ValueError("Identificadores de miembros repetidos.")
        member_ids.add(mid)
        try:
            share = float(m.get("share"))
            if not math.isfinite(share) or not 0 <= share <= 100 or round(share, 2) != share:
                raise ValueError()
        except (ValueError, TypeError):
            raise ValueError("Cada porcentaje debe estar entre 0 y 100, con hasta dos decimales.") from None
        result["members"].append({"id": mid, "name": clean_text(m.get("name"), "Nombre del miembro", 60),
                                  "share": share, "admin": m.get("admin") is True})
    if abs(sum(m["share"] for m in result["members"]) - 100) > 0.00001:
        raise ValueError("Los porcentajes de todos los miembros deben sumar 100 %.")
    task_ids = set()
    for t in tasks:
        if not isinstance(t, dict):
            raise ValueError("Tarea no válida.")
        tid = identifier(t.get("id"))
        if tid in task_ids:
            raise ValueError("Identificadores de tareas repetidos.")
        task_ids.add(tid)
        title = clean_text(t.get("name"), "Nombre de la tarea")
        minutes = integer(t.get("minutes"), f"Minutos de {title}", 1, 1440)
        frequency = t.get("frequency")
        if frequency not in ("daily", "weekly"):
            raise ValueError(f"Frecuencia no válida: {title}.")
        allowed = t.get("eligible")
        if not isinstance(allowed, list) or not allowed or any(not isinstance(x, str) or x not in member_ids for x in allowed):
            raise ValueError(f"Selecciona quién puede hacer «{title}».")
        if frequency == "daily":
            times = integer(t.get("times", 1), f"Turnos de {title}", 1, 6)
            days = list(range(7))
        else:
            if not isinstance(t.get("days"), list) or not t["days"]:
                raise ValueError(f"Marca los días de «{title}».")
            days = sorted(set(integer(d, "Día", 0, 6) for d in t["days"]))
            times = 1
        result["tasks"].append({"id": tid, "name": title, "minutes": minutes, "frequency": frequency,
                                "times": times, "days": days, "eligible": list(dict.fromkeys(allowed))})
    pins = raw.get("pins", {})
    if not isinstance(pins, dict):
        raise ValueError("Las asignaciones fijas deben ser un objeto JSON.")
    slots = {a["id"]:a for a in expand(result)}
    for sid, mid in pins.items():
        if sid not in slots or mid not in slots[sid]["eligible"]:
            raise ValueError(f"Asignación fija no compatible: {sid}.")
    result["pins"] = pins.copy()
    if len(expand(result)) > MAX_SLOTS:
        raise ValueError(f"Como máximo {MAX_SLOTS} turnos por semana.")
    return result


def expand(config):
    return [{"id": f'{t["id"]}:{d}:{n}', "task": t["id"], "name": t["name"], "day": d,
             "turn": n, "turns": t["times"], "minutes": t["minutes"], "eligible": t["eligible"][:]}
            for t in config["tasks"] for d in t["days"] for n in range(1, t["times"]+1)]


def totals(plan, members):
    out = {m["id"]: 0 for m in members}
    for a in plan:
        out[a["person"]] = out.get(a["person"], 0) + a["minutes"]
    return out


def targets(config, balance=None):
    total = sum(x["minutes"] for x in expand(config))
    target = {m["id"]: total * m["share"] / 100 for m in config["members"]}
    if not balance or not total:
        return target
    # Un saldo positivo significa que ya se han hecho minutos extra.
    desired = {p: v - balance.get(p, 0) for p, v in target.items()}
    # Proyección al simplex: objetivos no negativos que suman el total.
    sorted_values = sorted(desired.values(), reverse=True)
    threshold = 0
    running = 0
    for i, v in enumerate(sorted_values, 1):
        running += v
        candidate = (running - total) / i
        if v > candidate:
            threshold = candidate
    return {p: max(0, v-threshold) for p, v in desired.items()}


def allocate(config, previous=None, balance=None):
    """Greedy multistart + mejoras locales. Respeta elegibilidad y turnos íntegros.
    Busca minimizar la desviación cuadrática en minutos, con estabilidad en empates.
    No garantiza óptimo global; las restricciones pueden impedir el porcentaje exacto."""
    slots = expand(config)
    pins = config.get("pins", {})
    choices = lambda a: [pins[a["id"]]] if a["id"] in pins else a["eligible"]
    if not slots:
        return []
    goal = targets(config, balance)
    prev = {x["id"]: x["person"] for x in previous or []}
    best = None
    best_key = None
    ids = list(goal)
    rng = random.Random(37)
    def score(p, n):
        return (n-goal[p])**2
    for attempt in range(5):
        shuffled = slots[:]
        if attempt:
            rng.shuffle(shuffled)
        ordered = sorted(shuffled, key=lambda a: (len(choices(a)), -a["minutes"]))
        loads = dict.fromkeys(ids, 0)
        plan = []
        for a in ordered:
            m = a["minutes"]
            p = min(choices(a), key=lambda p: (score(p, loads[p]+m)-score(p, loads[p]), p != prev.get(a["id"]), loads[p], ids.index(p)))
            loads[p] += m
            plan.append({**a, "person": p})
        for _ in range(35):
            improvement = False
            for a in plan:
                p, m = a["person"], a["minutes"]
                options = []
                for q in choices(a):
                    if q != p:
                        diff = score(p, loads[p]-m)+score(q, loads[q]+m)-score(p, loads[p])-score(q, loads[q])
                        options.append((diff, q != prev.get(a["id"]), q))
                if options:
                    delta, _, q = min(options)
                    if delta < -1e-7:
                        loads[p] -= m; loads[q] += m; a["person"] = q
                        improvement = True
            if len(plan) <= 500:
                # Swap unequal durations when single transfers no longer improve.
                for i, a in enumerate(plan):
                    p, m = a["person"], a["minutes"]
                    for b in plan[i+1:]:
                        q, n = b["person"], b["minutes"]
                        if p == q or m == n or q not in choices(a) or p not in choices(b):
                            continue
                        delta = score(p, loads[p]-m+n)+score(q, loads[q]-n+m)-score(p, loads[p])-score(q, loads[q])
                        if delta < -1e-7:
                            loads[p] += n-m; loads[q] += m-n
                            a["person"], b["person"] = q, p
                            improvement = True
                            break
            if not improvement:
                break
        key = (round(sum(score(p, loads[p]) for p in ids), 8), sum(prev.get(a["id"]) not in (None, a["person"]) for a in plan))
        if best_key is None or key < best_key:
            best, best_key = plan, key
    order = {a["id"]: i for i, a in enumerate(slots)}
    return sorted(best, key=lambda a: (a["day"], order[a["id"]]))


def validate_plan(config, raw):
    if not isinstance(raw, list):
        raise ValueError("La planificación importada debe ser una lista.")
    slots = {x["id"]: x for x in expand(config)}
    result = []
    seen = set()
    for r in raw:
        if not isinstance(r, dict) or not isinstance(r.get("id"), str):
            raise ValueError("Turno importado no válido.")
        sid = r["id"]
        if sid not in slots or sid in seen or r.get("person") not in slots[sid]["eligible"] or (sid in config.get("pins", {}) and config["pins"][sid] != r.get("person")):
            raise ValueError(f"Turno duplicado, desconocido o persona no autorizada: {sid}.")
        seen.add(sid)
        result.append({**slots[sid], "person": r["person"]})
    if seen != set(slots):
        raise ValueError("La planificación importada debe asignar todos los turnos exactamente una vez.")
    return sorted(result, key=lambda a: a["day"])


def version_at(state, week):
    candidates = [v for v in state["versions"] if v["from"] <= week]
    return candidates[-1] if candidates else None


def week_view(state, week):
    if week in state["weeks"]:
        return copy.deepcopy(state["weeks"][week])
    v = version_at(state, week)
    if not v:
        return {"config": state["versions"][0]["config"], "base": [], "plan": []}
    return {"config": copy.deepcopy(v["config"]), "base": copy.deepcopy(v["plan"]), "plan": copy.deepcopy(v["plan"])}


def balances(state, before):
    # Cada semana alterada conserva la plantilla de referencia: no se cobra dos veces una compensación.
    balance = defaultdict(int)
    for week, snapshot in state["weeks"].items():
        if week >= before:
            continue
        for a in snapshot["plan"]:
            balance[a["person"]] += a["minutes"]
        for a in snapshot["base"]:
            balance[a["person"]] -= a["minutes"]
    return dict(balance)


def changes(old, new):
    a = {x["id"]: x for x in old}
    b = {x["id"]: x for x in new}
    result = []
    for sid in dict.fromkeys([*a, *b]):
        x, y = a.get(sid), b.get(sid)
        if x != y:
            result.append({"before": x, "after": y})
    return result
