import os
import json
import re
import tempfile
import unittest
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch

# Import with a temporary database; never write a personal or production database.
_TMP = tempfile.TemporaryDirectory()
os.environ["HOME_DB"] = str(Path(_TMP.name) / "test.sqlite3")
os.environ["SECRET_KEY"] = "test-only"
from app import app, db, init_db
from planner import allocate, balances, expand, monday, next_week, totals, validate_config, validate_plan, week_view, today

EXAMPLE = Path(__file__).resolve().parents[1] / "static" / "example.json"
def csrf(client):
    with client.session_transaction() as s:
        if "csrf" not in s: s["csrf"]="test-csrf"
        return s["csrf"]

def post(client,url,data=None,**kwargs):
    return client.post(url,data={**(data or {}),"csrf":csrf(client)},**kwargs)

def register(client,name):
    client.get("/register")
    r=post(client,"/register",{"username":name,"name":name,"password":"password-test-123"})
    assert r.status_code==302,r.data

def state_of(gid):
    with app.app_context():
        row=db().execute("SELECT state,revision FROM groups WHERE id=?",(gid,)).fetchone()
        return json.loads(row["state"]),row["revision"]

def draft_from(r):
    assert r.status_code==200,r.data
    return re.search(rb'/approve/([A-Za-z0-9_-]+)',r.data).group(1).decode()

class PlannerTest(unittest.TestCase):
    def test_exact_coverage_eligibility_and_balance(self):
        c=validate_config(json.loads(EXAMPLE.read_text()))
        a=allocate(c)
        self.assertEqual(len(a),103)
        self.assertEqual({x["id"] for x in a},{x["id"] for x in expand(c)})
        self.assertTrue(all(x["person"] in x["eligible"] for x in a))
        self.assertEqual(sum(totals(a,c["members"]).values()),1390)
        self.assertLessEqual(max(totals(a,c["members"]).values())-min(totals(a,c["members"]).values()),5)
        self.assertEqual(validate_plan(c,[{"id":x["id"],"person":x["person"]} for x in a]),a)
        with self.assertRaises(ValueError): validate_plan(c,a[:-1])

    def test_compensation_once(self):
        c=validate_config({"name":"Casa","members":[{"id":"p1","name":"A","share":50,"admin":True},{"id":"p2","name":"B","share":50,"admin":False}],
            "tasks":[{"id":"daily","name":"Tarea","minutes":10,"frequency":"daily","times":2,"eligible":["p1","p2"]}]})
        b=allocate(c); plan=allocate(c,b,{"p1":20,"p2":-20})
        self.assertEqual(totals(plan,c["members"]),{"p1":50,"p2":90})
        self.assertEqual(totals(b,c["members"]),{"p1":70,"p2":70})

class FlowTest(unittest.TestCase):
    def setUp(self):
        app.config["TESTING"]=True
        with app.app_context():
            db().execute("DELETE FROM drafts")
            db().execute("DELETE FROM groups")
            db().execute("DELETE FROM users")
            db().commit()
        self.a=app.test_client(); self.b=app.test_client(); self.outside=app.test_client()
        register(self.a,"A"); register(self.b,"B"); register(self.outside,"C")
        r=post(self.a,"/groups/create",{"name":"Casa"})
        self.gid=r.location.split("/")[2]
        self.root="/g/"+self.gid
        self.config={"name":"Casa test","members":[{"id":"p1","name":"A","share":50,"admin":True},{"id":"p2","name":"B","share":50,"admin":False}],"tasks":[
            {"id":"a","name":"Diaria","minutes":10,"frequency":"daily","times":2,"eligible":["p1","p2"]},
            {"id":"b","name":"Otra","minutes":20,"frequency":"daily","times":1,"eligible":["p1","p2"]}]}

    def prepare(self):
        r=post(self.a,self.root+"/preview",{"config":json.dumps(self.config)})
        d=draft_from(r)
        s,rev=state_of(self.gid)
        self.assertEqual(s["versions"][-1]["plan"],[])
        r=post(self.a,self.root+"/approve/"+d)
        self.assertEqual(r.status_code,302)
        s,rev=state_of(self.gid)
        self.assertIn("p2",s["invites"])
        post(self.b,"/groups/join",{"code":s["invites"]["p2"]})
        return state_of(self.gid)[0]

    def test_full_workflow(self):
        s=self.prepare()
        self.assertEqual(self.b.get(self.root+"/admin").status_code,403)
        self.assertEqual(self.outside.get(self.root).status_code,403)
        self.assertEqual(self.outside.get(self.root+"/notification-count").status_code,403)
        self.assertEqual(self.a.get(self.root).status_code,200)
        self.assertEqual(self.b.get(self.root+"?view=group").status_code,200)
        self.assertEqual(self.a.get(self.root+"/admin").status_code,200)
        self.assertEqual(self.b.get(self.root+"/swaps").status_code,200)
        w=monday(); a=week_view(s,w)["plan"]
        self.assertEqual(week_view(s,next_week())["plan"],a)
        # Simulate Monday to test swapping any pending future task in a deterministic week.
        with patch("app.today",return_value=__import__("datetime").date.fromisoformat(w)):
            x=next(t for t in a if t["person"]=="p1" and t["minutes"]==20)
            y=next(t for t in a if t["person"]=="p2" and t["minutes"]==10)
            post(self.a,self.root+"/request",{"slot":x["id"]})
            s,_=state_of(self.gid); r=s["requests"][0]
            self.assertEqual(self.b.get(self.root+"/notification-count").json["count"],1)
            self.assertEqual(self.b.get(self.root+"/swaps").status_code,200)
            post(self.b,self.root+"/offer/"+r["id"],{"give":[y["id"]]})
            s,_=state_of(self.gid); o=s["requests"][0]["offers"][0]
            self.assertEqual(self.a.get(self.root+"/swaps").status_code,200)
            self.assertEqual(post(self.b,self.root+"/offer/"+r["id"]+"/"+o["id"]+"/accept").status_code,403)
            post(self.a,self.root+"/offer/"+r["id"]+"/"+o["id"]+"/accept")
            s,_=state_of(self.gid)
            self.assertEqual(balances(s,next_week()),{"p1":-10,"p2":10})
            self.assertEqual(week_view(s,next_week())["plan"],a)
            self.assertEqual(self.b.get(self.root+"/notifications").status_code,200)
            self.assertEqual(self.a.get(self.root+"/export.json").status_code,200)
            # Proposed next plan includes a compensating one-week allocation.
            d=draft_from(post(self.a,self.root+"/preview",{"config":json.dumps(self.config)}))
            post(self.a,self.root+"/approve/"+d)
            s,_=state_of(self.gid)
            self.assertEqual(sum(balances(s,next_week(next_week())).values()),0)
            self.assertLessEqual(abs(balances(s,next_week(next_week())).get("p1",0)),5)
            self.assertEqual(week_view(s,next_week(next_week()))["plan"],s["versions"][-1]["plan"])

    def test_stale_preview_and_csrf(self):
        self.prepare()
        self.assertEqual(self.a.post(self.root+"/preview",data={"config":"{}"}).status_code,400)
        d=draft_from(post(self.a,self.root+"/preview",{"config":json.dumps(self.config)}))
        post(self.b,self.root+"/notifications/read")
        r=post(self.a,self.root+"/approve/"+d,follow_redirects=True)
        self.assertIn("caducado",r.data.decode())

if __name__=="__main__":
    unittest.main()
