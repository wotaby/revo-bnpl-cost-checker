#!/usr/bin/env python3
"""BL-054 verify: runs app.js core logic under node; T01-T06 + edge cases."""
import json, os, subprocess, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
passed = failed = 0

def js(expr):
    code = "const a=require(%s);console.log(JSON.stringify(%s));" % (json.dumps(os.path.join(ROOT, "app.js")), expr)
    p = subprocess.run(["node", "-e", code], capture_output=True, encoding="utf-8")
    if p.returncode: raise RuntimeError(p.stderr)
    return json.loads(p.stdout)

def check(name, cond, detail=""):
    global passed, failed
    if cond: passed += 1; print("PASS", name)
    else: failed += 1; print("FAIL", name, detail)

# T01 一括/2回
r = js("a.compute({amount:100000})")
check("T01 route A fee 0 total 100000", r["routes"]["A"]["fee"] == 0 and r["routes"]["A"]["total"] == 100000)
i2 = js("a.installment(100000,2,'smbc',0,0)")
check("T01 2-payment fee 0", i2["fee"] == 0 and i2["total"] == 100000, i2)
# T02 revo 18% 5000
v = js("a.revo(100000,18,5000)")
check("T02 24 months", v["months"] == 24, v)
check("T02 interest ~19,700 (+-500)", abs(v["interest"] - 19700) <= 500, v["interest"])
check("T02 total ~119,700 (+-500)", abs(v["total"] - 119700) <= 500, v["total"])
# T03 extra
v2 = js("a.revo(100000,18,10000)")
check("T03 11 months", v2["months"] == 11, v2)
check("T03 interest ~9,100 (+-500)", abs(v2["interest"] - 9100) <= 500, v2["interest"])
s = js("a.compute({amount:100000,preset:'smbc',revoPay:5000,extra:5000})")["saving"]
check("T03 saving via extra +5000", s["months"] > 0 and s["saved"] > 0, s)
s = js("a.compute({amount:100000,preset:'smbc',revoPay:5000,extra:5000})")["saving"]
# T04 Paidy
b = js("a.bnpl(18000,3,'konbini',0,'custom')")
check("T04 fee 792 total 18792", b["fee"] == 792 and b["total"] == 18792, b)
check("T04 bank transfer 0", js("a.bnpl(18000,3,'bank',0,'custom')")["fee"] == 0)
check("T04 apr equiv positive", b["aprEquiv"] > 0, b["aprEquiv"])
# T05 Merpay
b = js("a.bnpl(50000,1,'konbini',0,'merpay')")
check("T05 merpay fee 990 total 50990", b["fee"] == 990 and b["total"] == 50990, b)
check("T05 merpay tiers", [js("a.merpayKonbiniFee(%d)" % x) for x in (1999, 2000, 14999, 15000, 44999, 45000)] == [220, 330, 330, 440, 880, 990])
# T06 infinite-loop guard
v = js("a.revo(300000,18,3000)")
check("T06 impossible flagged, firstInterest 4500", v["impossible"] and v["firstInterest"] == 4500 and v["months"] == 0, v)
c = js("a.compute({amount:300000,preset:'smbc',revoPay:3000})")
check("T06 alert revo-loop present", any(a["id"] == "revo-loop" for a in c["alerts"]) and "4,500" in json.dumps(c["alerts"], ensure_ascii=False))
check("T06 equal-to-interest also blocked", js("a.revo(300000,18,4500)")["impossible"])
# edge cases
for inp in ["{}", "{amount:0}", "{amount:'abc',revoPay:-1}", "{amount:1000,revoPay:0,installCount:0,bnplCount:0}", "{amount:2000000,revoPay:1}"]:
    txt = json.dumps(js("a.compute(%s)" % inp))
    check("edge no NaN crash %s" % inp, "NaN" not in txt and "Infinity" not in txt)
check("edge 0% APR revo", js("a.revo(10000,0,1000)")["months"] == 10)
check("alerts include hotline 188", "188" in json.dumps(js("a.compute({})")["alerts"], ensure_ascii=False))
check("checklist has 188 + items", js("a.checklist(a.compute({}))").count("□") >= 7)
check("rakuten after-split alert", any(x["id"] == "atokara" for x in js("a.compute({preset:'rakuten',afterKara:true})")["alerts"]))
check("SMBC per100 fee 12x 100000", abs(js("a.installment(100000,12,'smbc',0,0)")["fee"] - 9840) < 1)
html = open(os.path.join(ROOT, "index.html"), encoding="utf-8").read()
check("html badge+disclaimer+188", "参考目安（2026年12月時点）" in html and "免責" in html and "188" in html)
check("no external CDN", "http://" not in html and "https://" not in html)
check("localStorage key", "revo_bnpl_cost_checker_v1" in open(os.path.join(ROOT, "app.js"), encoding="utf-8").read())
print("passed=%d failed=%d" % (passed, failed))
sys.exit(1 if failed else 0)
