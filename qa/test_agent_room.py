"""Run with python qa/test_agent_room.py from the app checkout. Uses no provider keys."""
import base64
import datetime
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import time
import urllib.error
import urllib.request

from playwright.sync_api import sync_playwright, expect

HERE = Path(__file__).resolve().parent
ROOT = Path(os.environ.get("AGENT_ROOM_ROOT", HERE.parent)).resolve()
REPORT = Path(os.environ.get("AGENT_ROOM_RESULTS", HERE / "results.json"))
results = []
browser = base = None
http = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def check(group, title, action):
    start = time.monotonic()
    try:
        detail = action()
        status = "PASS"
    except Exception as exc:
        status = "FAIL"
        detail = str(exc).strip() or type(exc).__name__
    results.append(dict(group=group, title=title, status=status, detail=detail,
                        seconds=round(time.monotonic()-start, 3)))
    print(status, title, flush=True)


def equal(got, wanted):
    assert got == wanted, f"Expected {wanted!r}; observed {got!r}"


def request(path, body=None, headers=None, origin=None):
    request = urllib.request.Request((origin or base)+path, data=body, headers=headers or {})
    try:
        response = http.open(request, timeout=10)
    except urllib.error.HTTPError as exc:
        response = exc
    with response:
        return response.status, response.read()


def api(path, payload, expected, key=None):
    headers = {"Content-Type": "application/json"}
    if key:
        headers["X-Provider-Key"] = key
    status, body = request(path, json.dumps(payload).encode(), headers)
    equal(status, expected)
    return json.loads(body)


def chat(provider, content="hello"):
    return dict(provider=provider, key="qa-"+provider, model="fixture",
                messages=[dict(role="user", content=content)])


def screen(fn, width=1280):
    ctx = browser.new_context(viewport={"width":width, "height":860})
    # Fixture media and citations are inert. Browser may only contact the local server.
    ctx.route("**/*", lambda route: route.continue_() if route.request.url.startswith(base+"/") else route.abort())
    p = ctx.new_page()
    p.set_default_timeout(10000)
    p.set_default_navigation_timeout(30000)
    errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    try:
        p.goto(base)
        detail = fn(p)
        equal(errors, [])
        return detail
    finally:
        ctx.close()


def settings(p, specialists=(), tools=False):
    p.locator("header .settings").click()
    p.fill("#key", "qa-openrouter")
    if tools:
        p.locator("#toolKeys summary").click()
        p.fill("#runwayKey","qa-runway")
        p.fill("#resendKey","qa-resend")
    for cap, provider in specialists:
        g = p.locator(f'[data-id="{cap}"]')
        g.locator("summary").click()
        g.locator(".route-enabled").check()
        g.locator("select").select_option(provider)
        g.locator("input[type=password]").fill("qa-"+provider)
    p.click('button[value="save"]')
    expect(p.locator("dialog")).not_to_be_visible()


def task(p, text, workflow=None):
    if workflow:
        p.select_option("#workflow",workflow)
    p.fill("#taskText",text)
    p.click("#taskForm button")


def integration_tests():
    for provider in ["openrouter","openai","anthropic","groq","gemini","deepseek","xai","perplexity"]:
        def adapter(prov=provider):
            result = api("/api/chat",chat(prov),200)
            equal(result["reply"],"Fixture response 1")
            equal(len(result["sources"]),int(prov=="perplexity"))
        check("HTTP & providers","Text adapter / "+provider,adapter)
    for name,payload,expected in [
        ("Missing API key",{**chat("openai"),"key":""},400),
        ("Unsupported provider",chat("unlisted"),400),
        ("Empty conversation",{**chat("openai"),"messages":[]},400),
        ("Invalid provider credential",{**chat("openai"),"key":"qa-wrong"},401),
        ("Provider rate limit",chat("openai","LIMIT_CASE"),429),
        ("Empty provider reply",chat("openai","EMPTY_CASE"),502),
        ("JSON null input is a client error",None,400)
    ]:
        check("HTTP & providers",name,lambda p=payload,e=expected:equal(api("/api/chat",p,e).get("error") is not None,True))
    check("HTTP & providers","Malformed JSON",lambda:equal(request("/api/chat",b"{",{"Content-Type":"application/json"})[0],400))
    check("HTTP & providers","Oversized chat request",lambda:equal(request("/api/chat",b" "*401000,{"Content-Type":"application/json"})[0],413))
    check("HTTP & providers","Audio upload requires multipart",lambda:equal(request("/api/transcribe",b"{}")[0],400))
    check("HTTP & providers","Video prompt length limit",lambda:equal("error" in api("/api/video/create",{"prompt":"a"*1001},400,"qa-runway"),True))
    check("HTTP & providers","Email requires explicit confirmation",lambda:equal("error" in api("/api/application/send",{"confirmed":False},400,"qa-resend"),True))
    for name in ["app.js","actions.js","routes.js","style.css","index.html"]:
        path="/" if name=="index.html" else "/"+name
        def served(asset=name,endpoint=path):
            status,body=request(endpoint,origin=os.environ.get("AGENT_ROOM_PREVIEW","http://127.0.0.1:3000"))
            equal(status,200)
            equal(hashlib.sha256(body).hexdigest(),hashlib.sha256((ROOT/asset).read_bytes()).hexdigest())
        check("Preview","Running preview serves checkout / "+name,served)


def production_tests():
    password="qa-owner-password-used-only-on-loopback"
    env={**os.environ,"NODE_ENV":"production","APP_PASSWORD":password,
         "APP_ORIGIN":"https://agent.example.org","HOST":"127.0.0.1","PORT":"0"}
    def fail_closed():
        result=subprocess.run(["node",str(ROOT/"server.mjs")],env={**env,"APP_PASSWORD":""},
                              capture_output=True,text=True,timeout=6)
        assert result.returncode and "requires APP_PASSWORD" in result.stderr
    check("Production","Startup fails closed without owner credentials",fail_closed)
    proc=subprocess.Popen(["node","--import",str(HERE/"provider-fixture.mjs"),str(ROOT/"server.mjs")],
                          env=env,stdout=subprocess.PIPE,text=True)
    try:
        address="http://127.0.0.1:"+proc.stdout.readline().strip().rsplit(":",1)[-1]
        auth="Basic "+base64.b64encode(("owner:"+password).encode()).decode()
        headers={"Authorization":auth,"Content-Type":"application/json"}
        check("Production","Health endpoint reports ready",lambda:equal(request("/healthz",origin=address)[0],200))
        check("Production","Unauthenticated hub requires login",lambda:equal(request("/",origin=address)[0],401))
        check("Production","Unauthenticated API requires login",lambda:equal(request("/api/chat",b"{}",origin=address)[0],401))
        def owner():
            with http.open(urllib.request.Request(address,headers=headers)) as res:
                equal(res.status,200)
                equal(res.headers["X-Content-Type-Options"],"nosniff")
                assert "frame-ancestors 'none'" in res.headers["Content-Security-Policy"]
                equal(res.headers["Cache-Control"],"no-store")
        check("Production","Owner can load protected UI with browser policies",owner)
        check("Production","Mismatched browser origin is rejected",lambda:equal(request("/api/chat",b"{}",{**headers,"Origin":"https://other.example"},address)[0],403))
        check("Production","JSON routes enforce content type",lambda:equal(request("/api/chat",b"{}",{**headers,"Content-Type":"text/plain"},address)[0],415))
        payload=json.dumps(chat("openai")).encode()
        check("Production","Authorized same-origin task crosses provider boundary",lambda:equal(request("/api/chat",payload,{**headers,"Origin":env["APP_ORIGIN"]},address)[0],200))
        def limit():
            for _ in range(121):
                code,_=request("/api/chat",b"{}",headers,address)
                if code==429:return
                equal(code,400)
            raise AssertionError("120/minute budget did not activate")
        check("Production","Per-process request budget returns HTTP 429",limit)
    finally:
        proc.terminate();proc.wait(timeout=20)
    check("Production","SIGTERM closes idle server successfully",lambda:equal(proc.returncode,0))

def browser_tests():
    def run(name,fn,width=1280):
        check("Browser",name,lambda:screen(fn,width))

    def catalog(p):
        p.fill("#search","Claude")
        equal(p.locator("#grid .card").count(),1)
        equal(p.locator("#grid a").get_attribute("href"),"https://claude.ai/")
        p.fill("#search","nothing-matches");expect(p.locator("#grid")).to_have_text("No matching agents.")
    run("Model search and external account link",catalog)
    def missing(p):
        task(p,"Write a short brief");expect(p.locator("dialog")).to_be_visible()
        equal(p.locator("#recent button").count(),0)
    run("Missing credentials preserve unsubmitted task",missing)

    def profiles(p):
        settings(p,[("coding","anthropic"),("reasoning","deepseek")],True)
        p.reload();p.fill("#taskText","Implement a parser")
        note=p.locator("#routeNote").inner_text()
        assert "Anthropic" in note and "DeepSeek" in note,note
        assert "qa-" not in p.evaluate("JSON.stringify(localStorage)")
        p.click("#taskForm button");expect(p.locator("dialog")).to_be_visible()
        equal(p.locator('[data-id=coding] input[type=password]').input_value(),"")
    run("Route preferences persist and secrets clear on reload",profiles)

    def conversation(p):
        settings(p);task(p,"Initial question","chat")
        expect(p.locator("#thread")).to_contain_text("Fixture response 1")
        p.select_option("#picker","1");p.fill("#prompt","Continue");p.click("#composer button")
        expect(p.locator("#thread")).to_contain_text("Fixture response 3")
        p.reload();p.click("#recent button");equal(p.locator("#thread .msg").count(),4)
    run("Chat switches model and keeps four messages after reload",conversation)

    def revise(p):
        settings(p,[("coding","anthropic"),("reasoning","deepseek")])
        task(p,"REVISE_CASE implement report","coding")
        p.get_by_text("Apply changes",exact=True).click()
        p.locator("#runPanel summary").click();expect(p.locator("#runPanel pre")).to_have_text("Revision 2")
        with p.expect_download() as dl:p.get_by_text("Download file",exact=True).click()
        equal(Path(dl.value.path()).read_text(),"Revision 2")
        p.reload();p.click("#recent button");expect(p.locator("#runPanel")).to_contain_text("Applied")
    run("Separate builder/reviewer keys, revision, approval, download and reload",revise)

    def rejected(p):
        settings(p);task(p,"REJECT_CASE","general")
        expect(p.locator("#runPanel")).to_contain_text("Changes requested")
        equal(p.get_by_text("Apply changes",exact=True).count(),0)
    run("Second rejection stops without applying files",rejected)
    def malformed(p):
        settings(p);task(p,"BAD_JSON","general");expect(p.locator("#runPanel strong")).to_have_text("Failed")
    run("Malformed model response marks run failed",malformed)
    def cancel(p):
        settings(p);task(p,"SLOW_CASE","general");p.get_by_text("Cancel run").click()
        expect(p.locator("#runPanel strong")).to_have_text("Cancelled")
    run("Cancel in-flight run",cancel)
    def discard(p):
        settings(p);task(p,"Prepare work","general");p.get_by_text("Discard changes").click()
        expect(p.locator("#runPanel strong")).to_have_text("Discarded");equal(p.locator("#runPanel summary").count(),0)
    run("Discard proposal leaves project empty",discard)
    def research(p):
        settings(p,[("deep","perplexity")]);task(p,"Research this topic","deep")
        expect(p.locator("#thread")).to_contain_text("https://sources.invalid/example")
    run("Deep research attributes sources",research)
    for provider in ["openai","groq"]:
        def audio(p,prov=provider):
            settings(p,[("audio",prov)]);p.select_option("#workflow","audio")
            p.locator("#audioFile").set_input_files(dict(name="sample.wav",mimeType="audio/wav",buffer=b"synthetic fixture bytes"))
            p.click("#taskForm button");expect(p.locator("#thread")).to_contain_text("Fixture transcript.")
            p.reload();p.click("#recent button");expect(p.locator("#thread")).to_contain_text("Fixture transcript.")
        run("Transcription upload and persistence / "+provider,audio)
    for fails in [False,True]:
        def video(p,failed=fails):
            settings(p,tools=True);task(p,"Make a video "+("FAIL" if failed else "of a flower"))
            if failed:expect(p.locator("#actionPanel")).to_contain_text("Fixture render failed",timeout=12000)
            else:
                expect(p.locator("#actionPanel a")).to_have_attribute("href","https://media.invalid/qa.mp4",timeout=12000)
                equal(p.locator("video").get_attribute("src"),"https://media.invalid/qa.mp4")
        run("Video polls to "+("failure" if fails else "success with media link"),video)

    def application(p):
        settings(p,tools=True);task(p,"Apply for a developer job")
        p.get_by_text("Apply changes",exact=True).click()
        p.get_by_label("From · verified Resend sender").fill("sender@example.org")
        p.get_by_label("Employer email").fill("hiring@example.org")
        sends=[];p.on("request",lambda req:sends.append(req.url) if req.url.endswith("/api/application/send") else None)
        p.once("dialog",lambda d:d.dismiss());p.get_by_text("Review email",exact=True).click()
        equal(len(sends),0)
        p.once("dialog",lambda d:d.accept());p.get_by_text("Review email",exact=True).click()
        expect(p.locator("#actionPanel")).to_contain_text("qa-mail-001");equal(len(sends),1)
        p.reload();p.click("#recent button");expect(p.locator("#actionPanel")).to_contain_text("qa-mail-001")
    run("Application attachment, decline, confirm once and persist receipt",application)

    def mobile(p):
        equal(p.evaluate("document.documentElement.scrollWidth <= innerWidth"),True)
        p.get_by_role("button",name="Start Claude room").click()
        expect(p.locator("#composer")).to_be_visible()
        equal(p.evaluate("document.documentElement.scrollWidth <= innerWidth"),True)
    run("Mobile hub and room fit a 390px viewport",mobile,390)

    def filenames(p):
        settings(p);p.select_option("#workflow","job")
        p.locator("#sourceFiles").set_input_files(dict(name="My Resume.txt",mimeType="text/plain",buffer=b"Fixture CV."))
        notices=[];p.on("dialog",lambda d:(notices.append(d.message),d.dismiss()))
        task(p,"Prepare job application","job")
        equal(notices,[]);expect(p.locator("#runPanel")).to_contain_text("My Resume.txt")
    run("Résumé with spaces in filename can be attached",filenames)
    def intent(p):
        p.fill("#taskText","Explain how to make a video.")
        note=p.locator("#routeNote").inner_text()
        assert "Runway" not in note,f"Informational question selected {note}"
    run("Informational video question avoids paid render route",intent)
    def tabs(p):
        second=p.context.new_page();second.goto(base)
        p.get_by_role("button",name="Start Claude room").click()
        second.get_by_role("button",name="Start Grok room").click()
        p.reload();equal(p.locator("#recent button").all_text_contents(),["Grok room","Claude room"])
    run("New rooms in two tabs survive reload",tabs)


if __name__=="__main__":
    started=datetime.datetime.now(datetime.timezone.utc).isoformat()
    server=subprocess.Popen(["node","--import",str(HERE/"provider-fixture.mjs"),str(ROOT/"server.mjs")],
                            stdout=subprocess.PIPE,text=True,cwd=ROOT,env={**os.environ,"PORT":"0","HOST":"127.0.0.1","NODE_ENV":"test","APP_PASSWORD":"","APP_ORIGIN":""})
    try:
        port=int(server.stdout.readline().strip().rsplit(":",1)[-1])
        base=f"http://127.0.0.1:{port}"
        integration_tests()
        production_tests()
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=None if os.environ.get("AGENT_ROOM_BROWSER")=="bundled" else shutil.which("chromium"),args=["--no-sandbox"])
            version=browser.version
            browser_tests()
            browser.close()
    finally:
        server.terminate();server.wait(timeout=5)
    assets={p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in ROOT.iterdir() if p.suffix in {".js",".mjs",".html",".css"}}
    REPORT.write_text(json.dumps(dict(started=started,finished=datetime.datetime.now(datetime.timezone.utc).isoformat(),
        node=subprocess.check_output(["node","-v"],text=True).strip(),chromium=version,sha256=assets,cases=results),indent=2))
    failures=sum(row["status"]=="FAIL" for row in results)
    print(f"{len(results)} checks; {failures} failed. Results: {REPORT}")
    raise SystemExit(int(bool(failures)))
