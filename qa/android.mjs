// spec/index.md, "Story: Enter a simulation"
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { lstatSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statfsSync } from "node:fs";
import { request } from "node:https";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, resolve } from "node:path";
import { collapsedSearch, journeys, researchSteps, validControl } from "./practice-actions.mjs";

const modes = {
  link: { device: "pixel_6", offline: true },
  browser: { device: "pixel_tablet", offline: false },
};
const component = /^([A-Za-z]\w*(?:\.[A-Za-z]\w*)+)\/((?:[A-Za-z]\w*)?(?:\.[A-Za-z]\w*)+)$/;
const stories = new Map(readFileSync(new URL("../src/buttons.html", import.meta.url), "utf8").trim().split(/\r?\n/)
  .map(html => [/data-quint="([^"]+)"/.exec(html)[1], /data-story='spec\/index\.md, "Story: ([^"]+)"'/.exec(html)[1]]));
const mediaSites = {
  tiktok: { kind: "video" },
  youtube: {
    kind: "video",
    play: ['.ytp-large-play-button[data-action="play"]', "Play"],
    pause: ['.ytp-play-button[data-action="pause"]', "Pause (k)"],
  },
  spotify: {
    kind: "audio",
    play: ['.sp-detail button[data-testid="play-button"][data-action="play"]', "Play"],
    pause: ['.sp-detail button[data-testid="play-button"][data-action="pause"]', "Pause"],
  },
};
const expectedOrigin = expected => typeof expected === "string" ? new URL(expected).origin : expected.origin;
const matchesUrl = (expected, url) => typeof expected === "string" ? url === expected : expected.match(url);

const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
function smallFile(file) {
  const stats = lstatSync(file);
  assert.ok(stats.isFile() && stats.size > 0 && stats.size <= 8192, "Expected a small regular file");
  return readFileSync(file);
}

export function deviceSession(file) {
  const source = JSON.parse(smallFile(file));
  assert.equal(source.name, "Vibestack device simulation");
  const url = new URL(source.origin);
  assert.ok(url.origin === source.origin && url.protocol === "https:" &&
    url.hostname === "127.0.0.1" && Number(url.port) >= 1024, "Expected an exact loopback HTTPS origin");
  assert.ok(isAbsolute(source.caFile) && basename(source.caFile) === "ca.pem");
  const pem = smallFile(source.caFile);
  assert.equal(sha256(pem), source.caFileSha256, "Wrong public certificate file");
  assert.match(pem.toString(), /^-----BEGIN CERTIFICATE-----\r?\n[A-Za-z0-9+/=\r\n]+\r?\n-----END CERTIFICATE-----\r?\n?$/);
  const cert = new X509Certificate(pem);
  assert.equal(sha256(cert.raw), source.caSha256, "Wrong certificate fingerprint");
  assert.equal(cert.subject, "CN=Vibestack temporary device test CA");
  assert.ok(cert.ca && cert.checkIssued(cert) && cert.verify(cert.publicKey), "Expected the temporary test CA");
  assert.ok(cert.validFromDate <= Date.now() && Date.now() < cert.validToDate &&
    cert.validToDate - cert.validFromDate <= 48 * 3600000, "Expected an active two-day test CA");
  return { origin: url.origin, port: url.port, pem, cert };
}

async function localJson({ origin, pem }, path, body) {
  const response = await new Promise((accept, reject) => {
    const method = body ? { method:"POST",headers:{"content-type":"application/json"} } : {};
    request(origin + path, { ca:pem, agent:false, signal:AbortSignal.timeout(10000), ...method }, accept)
      .on("error",reject).end(body && JSON.stringify(body));
  });
  assert.equal(response.statusCode, 200);
  let text = "";
  response.setEncoding("utf8");
  for await (const chunk of response) {
    text += chunk;
    assert.ok(text.length <= 1048576);
  }
  return JSON.parse(text);
}

export async function checkServer(session, run, research, full = false) {
  const ids = Object.keys(journeys);
  if (research) {
    const policy = await localJson(session,"/api/policy?run=" + run,{ readOnlySites:ids });
    assert.deepEqual(policy,{ version:1, run, readOnlySites:ids });
  }
  const { sites } = await localJson(session,"/api/catalog?run=" + run);
  assert.deepEqual(sites.map(site => site.id).sort(), ids.sort());
  for (const { id, path, search, readOnly } of sites) {
    assert.equal(path, "/sites/" + id + "/");
    assert.ok(["q","search","search_query"].includes(search.field));
    if (research) assert.equal(readOnly,true);
    else if (full) assert.ok(!readOnly);
  }
  if (full) {
    const { tasks } = await localJson(session,"/api/tasks?run=" + run);
    assert.deepEqual(tasks.map(task => task.id).sort(), ids.sort());
    assert.ok(tasks.every(task => task.completed === false), "Expected all practice tasks to start incomplete");
  }
  return sites.map(({ id, path, title, search }) => ({ id, name:title, search, url:session.origin + path + "?run=" + run }));
}

function readApk(sdk, apk, app, session) {
  const tools = join(sdk, "build-tools");
  const version = readdirSync(tools).filter(name => /^\d+\.\d+\.\d+$/.test(name)).sort((a,b) => a.localeCompare(b,"en",{numeric:true})).at(-1);
  assert.ok(version, "Install Android build tools");
  const tool = (name,...args) => execFileSync(join(tools,version,name),args,{encoding:"utf8",maxBuffer:16 * 1024 * 1024});
  const result = tool("aapt","dump","badging",apk);
  assert.equal(/^package: name='([^']+)'/m.exec(result)?.[1],app.id);
  assert.match(result,/^application-debuggable$/m);
  const manifest = tool("aapt","dump","xmltree",apk,"AndroidManifest.xml");
  const table = tool("aapt2","dump","resources",apk);
  const policy = /android:networkSecurityConfig\([^)]+\)=@(0x[\da-f]+)/.exec(manifest)?.[1];
  const config = /^ {4}resource (0x[\da-f]+) xml\/(\w+)\n((?: {6}[^\n]+\n)*)/gm;
  const entries = [...table.matchAll(config)].filter(row => row[1] === policy);
  assert.ok(policy && entries.length === 1, "Missing network security config");
  const resource = entries[0][2];
  assert.equal(entries[0][3].trim(),"() (file) res/xml/" + resource + ".xml type=XML");
  const issuer = /^ {4}resource (0x[\da-f]+) raw\/twins_test_ca\n((?: {6}[^\n]+\n)*)/m.exec(table);
  assert.ok(issuer && issuer[2].trim() === "() (file) res/raw/twins_test_ca.pem", "Missing simulator CA resource");
  const ca = issuer[1];
  const xml = tool("aapt","dump","xmltree",apk,"res/xml/" + resource + ".xml").trim().replace(/ \(line=\d+\)$/gm,"");
  const local = [
    "  E: domain-config",
    "    A: cleartextTrafficPermitted=(type 0x12)0x0",
    "    E: domain",
    "      A: includeSubdomains=(type 0x12)0x0",
    '      C: "127.0.0.1"',
    "    E: trust-anchors",
    "      E: certificates",
    "        A: src=@" + ca,
  ];
  const base = ["E: network-security-config","  E: base-config","    A: cleartextTrafficPermitted=(type 0x12)0x0"];
  assert.ok([[...base,...local],[...base,"    E: trust-anchors",...local]].some(lines => lines.join("\n") === xml),
    "Unexpected simulator trust or cleartext policy");
  const bytes = execFileSync("unzip",["-p",apk,"res/raw/twins_test_ca.pem"],{maxBuffer:8192});
  assert.ok(bytes.equals(Buffer.from(session.cert.toString())),"APK belongs to a different simulator");
}

async function until(read, signal, label) {
  try {
    while (!signal.aborted) {
      const found = await read();
      if (found) return found;
      await once(AbortSignal.timeout(300),"abort",{signal});
    }
  } catch (error) {
    if (!signal.aborted) throw error;
  }
  const task = typeof label === "function" ? label() : label;
  throw new Error("Timed out waiting for " + task, {cause: signal.reason});
}

function visibleTarget(target) {
  if (!target.description?.startsWith("{")) return true;
  const view = JSON.parse(target.description);
  return view.visible === true && view.attached === true && view.width > 0 && view.height > 0;
}

async function webView(port, expected, signal, previous) {
  const endpoint = "127.0.0.1:" + port;
  const origin = expectedOrigin(expected);
  let observed = "";
  return await until(async () => {
    const response = await fetch("http://" + endpoint + "/json", {signal,redirect:"error"});
    const pages = (await response.json()).filter(t => t.type === "page");
    const matchingOrigin = pages.filter(t => URL.parse(t.url)?.origin === origin);
    const matches = pages.filter(t => matchesUrl(expected,t.url) && visibleTarget(t));
    observed = " (" + pages.length + " pages, " + matchingOrigin.length + " on the expected origin, " +
      matches.length + " visible destinations)";
    if (previous) {
      const current = pages.find(t => t.id === previous.id);
      observed += " original present=" + !!current + " changed=" + (!!current && current.url !== previous.url);
    }
    assert.ok(matches.length <= 1, "Ambiguous WebView");
    return matches[0];
  },signal,() => (previous ? "navigation to the local link" : "the expected WebView") + observed);
}

async function page(port, expected, signal, visit = {}) {
  const endpoint = "127.0.0.1:" + port;
  const target = await webView(port,expected,signal);
  const socket = new URL(target.webSocketDebuggerUrl);
  assert.ok(socket.protocol === "ws:" && socket.host === endpoint &&
    /^\/devtools\/page\/[\w.-]+$/.test(socket.pathname) && !socket.username && !socket.password && !socket.search && !socket.hash);
  const ws = new WebSocket(socket);
  const lost = new AbortController();
  ws.addEventListener("close",() => { visit.closed = true; lost.abort(); },{once:true});
  const active = AbortSignal.any([signal,lost.signal]);
  await once(ws,"open",{signal:active});
  let id = 0;
  const send = async (method,params = {}) => {
    if (method.startsWith("Input.")) visit.sent = true;
    ws.send(JSON.stringify({id:++id,method,params}));
    while (ws.readyState === WebSocket.OPEN) {
      const [message] = await once(ws,"message",{signal:active});
      const response = JSON.parse(message.data);
      if (response.id !== id) continue;
      assert.equal(response.error,undefined);
      return response.result;
    }
    active.throwIfAborted();
    throw new Error("WebView disconnected");
  };
  const evaluate = async (expression, options = {}) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true,...options});
    assert.equal(exceptionDetails,undefined);
    return result.value;
  };
  const tap = async (selector, name = "", destination, action) => {
    let count = 0;
    const at = await until(async () => {
      const point = await evaluate("(() => {" +
        "const list = Array.from(document.querySelectorAll(" + JSON.stringify(selector) + "));" +
        "const matches = list.filter(e => e.getClientRects().length && e.checkVisibility({visibilityProperty:true})).filter(e => !"+ JSON.stringify(name) +" || (e.getAttribute('aria-label') || e.innerText.trim()) === " + JSON.stringify(name) + ");" +
        "if(matches.length !== 1)return matches.length;const e = matches[0];" +
        "const action=" + JSON.stringify(action) + ";" +
        "if(action && !(" + validControl + ")(e,action)) return false;" +
        "const destination=" + JSON.stringify(destination) + ";if(destination && e.href !== destination)return false;" +
        "const center = () => {const b=e.getBoundingClientRect(),lx=b.left+b.width/2,ly=b.top+b.height/2;" +
        "const vv=window.visualViewport,ox=vv?vv.offsetLeft:0,oy=vv?vv.offsetTop:0,scale=vv?vv.scale:1;" +
        "const vvw=vv?vv.width:innerWidth,vvh=vv?vv.height:innerHeight;" +
        "if(!e.isConnected||lx<ox||lx>ox+vvw||ly<oy||ly>oy+vvh||!e.contains(document.elementFromPoint(lx,ly)))return null;" +
        "return {x:(lx-ox)*scale,y:(ly-oy)*scale,vh:innerHeight,vvh,oy,scale}};" +
        "if(!center()) e.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});" +
        "return new Promise(done => requestAnimationFrame(() => {" +
        "const first=center();if(!first)return done(1);" +
        "setTimeout(() => requestAnimationFrame(() => {" +
        "const second=center();" +
        "if(!second||Math.abs(first.x-second.x)>=1||Math.abs(first.y-second.y)>=1||Math.abs(first.vh-second.vh)>=1||Math.abs(first.vvh-second.vvh)>=1||Math.abs(first.oy-second.oy)>=1||Math.abs(first.scale-second.scale)>=0.01)return done(1);" +
        "done({x:second.x,y:second.y})}),100)}))})()");
      assert.notEqual(point,false,"Unexpected form target or binding");
      if (Number.isSafeInteger(point)) { count = point; return; }
      return point;
    },signal,() => "the " + (name || selector) + " touch target (" + count + " matching controls)");
    await send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[at]});
    try {
      await send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
    } catch (error) {
      if (!(destination || action) || !lost.signal.aborted || signal.aborted) throw error;
    }
    if (destination) {
      const opened = await webView(port,destination,signal,target);
      process.stderr.write("Local navigation confirmed. Replaced target=" + (opened.id !== target.id) + "\n");
    }
  };
  return { evaluate,tap,send,signal,close:() => ws.close() };
}

async function browserShell(port, entry, signal) {
  process.stderr.write("Locating the app's browser shell.\n");
  const shell = await page(port,"https://localhost/",signal);
  try {
    let status = "", postponed = false;
    await until(async () => {
      const state = await shell.evaluate(`(() => {
        const buttons = Array.from(document.querySelectorAll("button[aria-current=true]:enabled"));
        return {
          ready: document.readyState === "complete",
          visible: document.visibilityState === "visible",
          mounted: !!document.getElementById("root")?.childElementCount,
          home: buttons.some(b => b.textContent.trim() === "Home"),
          setup: document.querySelectorAll('section[aria-label="Setting up"]').length,
          resume: Array.from(document.querySelectorAll("button:enabled")).some(b => b.textContent.trim() === "Carry on setting up"),
          internet: document.querySelectorAll('button[aria-label="Internet"]').length,
          enabled: document.querySelectorAll('button[aria-label="Internet"]:enabled').length,
          chrome: Number(/Chrome[/](\\d{1,4})/.exec(navigator.userAgent)?.[1] || 0)
        };
      })()`);
      status = JSON.stringify(state);
      if (state.ready && state.visible && state.setup === 1 && !postponed) {
        process.stderr.write("Postponing tablet setup with Close.\n");
        await shell.tap('section[aria-label="Setting up"] button:enabled',"Close");
        postponed = true;
      }
      return state.ready && state.visible && state.setup === 0 && (!postponed || state.resume) && state.home && state.enabled === 1;
    },signal,() => "the app's Home " + status);
    process.stderr.write("Opening Internet from the app's Home " + status + "\n");
    await shell.tap('button[aria-label="Internet"]:enabled');
    await shell.tap('input[aria-label="Address"]');
    await until(() => shell.evaluate('document.activeElement.matches(\'input[aria-label="Address"]\')'),signal,"the focused address bar");
    process.stderr.write("Entering the local directory in the app's address bar.\n");
    await shell.send("Input.insertText",{text:entry});
    await until(async () => await shell.evaluate('document.querySelector(\'input[aria-label="Address"]\').value') === entry,signal,"the local address");
    process.stderr.write("Opening the local directory with Go.\n");
    await shell.tap("button:enabled","Go");
    return shell;
  } catch (error) {
    shell.close();
    throw error;
  }
}

function actionSpec(action, version, item) {
  const quint = stories.has(action) ? action : "participate";
  const story = stories.get(quint);
  assert.ok(story, "Unknown story for " + action);
  return { id: action, quint, story, version, ...(item ? { item } : {}) };
}

async function verifyMedia(tab, kind) {
  let observed = "";
  await until(async () => {
    const info = await tab.evaluate(`(async () => {
      const el = document.querySelector(${JSON.stringify(kind)});
      if (!el) return { found: false };
      let playError = null;
      if (el.paused) { try { await el.play(); } catch (err) { playError = err?.name || String(err); } }
      return {
        found: true,
        src: el.currentSrc || el.getAttribute("src") || "",
        readyState: el.readyState,
        paused: el.paused,
        error: el.error ? el.error.code : null,
        playError,
        currentTime: el.currentTime,
        videoWidth: ${kind === "video" ? "el.videoWidth" : "1"},
        videoHeight: ${kind === "video" ? "el.videoHeight" : "1"}
      };
    })()`, { userGesture: true });
    observed = JSON.stringify(info);
    return info.found && info.error === null && info.readyState >= 2 && !info.paused &&
      info.currentTime > 0 && info.videoWidth > 0 && info.videoHeight > 0;
  }, tab.signal, () => "HTML5 " + kind + " playback " + observed);
}

// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Exchange messages"
// spec/index.md, "Story: Participate on a site"
// spec/index.md, "Story: Review and confirm"
async function researchSite(session,site,visit,full = false,mediaVerified = []) {
  const { id, url, search } = site;
  const { searchParams } = new URL(url);
  const run = searchParams.get("run");
  const entry = session.origin + "/?run=" + run;
  const scope = full ? {
    origin: session.origin,
    match: href => {
      const parsed = URL.parse(href);
      return !!parsed && parsed.origin === session.origin &&
        parsed.pathname.startsWith("/sites/" + id + "/") && parsed.searchParams.get("run") === run;
    },
  } : url;
  const read = async () => {
    const state = await localJson(session,"/api/" + id + "/state?run=" + run);
    assert.deepEqual([state.site,state.run,state.readOnly ?? false],[id,run,!full]);
    if (!full) assert.deepEqual(state.receipts,[]);
    return state;
  };
  let state = await read();
  assert.deepEqual([state.phase,state.version],["guest","0"]);
  async function submit(action,label,phase,item,query,customSelector) {
    const { version } = state;
    const expected = actionSpec(action,version,item);
    const selector = customSelector ?? ((action === "search" ? '[role="search"] ' : "") +
      (action === "selectItem" && id === "craigslist" ? "a" : action === "selectItem" && id === "instacart" ? 'a[role="button"]' : "button") +
      '[data-action="' + action + '"]' + (action === "verify" ? '[name=approved][value=true]' : ""));
    await visit(scope,async tab => {
      let enter = false;
      let compactGoogle = false;
      if (action === "search") {
        const field = '[role="search"] :is(input,textarea)[name="' + search.field + '"]:not([type="hidden"])';
        const current = "document.querySelector(" + JSON.stringify(field) + ")";
        if (collapsedSearch[id] && !await tab.evaluate(current + ".checkVisibility({visibilityProperty:true})"))
          await tab.tap(collapsedSearch[id],"Search");
        compactGoogle = id === "google" && await tab.evaluate(current + ".matches('input#mib.FjeS4b[type=text]')");
        const fieldName = compactGoogle ? "Google Search" : search.label;
        await tab.tap(field,fieldName);
        await until(() => tab.evaluate("document.activeElement === " + current),tab.signal,"the focused search field");
        const button = "document.querySelector(" + JSON.stringify(selector) + ")";
        assert.ok(await tab.evaluate("(() => {const q = " + current + ", b = " + button + ";" +
          "return q.form === b.form && q.value === '' && ['textarea','text','search'].includes(q.type) && " +
          "q.getAttribute('aria-label') === " + JSON.stringify(fieldName) + " && (" + validControl + ")(b," + JSON.stringify(expected) + ")})()"));
        await tab.send("Input.insertText",{text:query});
        await until(() => tab.evaluate(current + ".value === " + JSON.stringify(query)),tab.signal,"the search query");
        const visible = await tab.evaluate(button + ".checkVisibility({visibilityProperty:true})");
        if (!visible) assert.ok(["spotify","youtube"].includes(id), "Search control unexpectedly hidden");
        if (id === "taskrabbit") assert.ok(await tab.evaluate(button + ".type === 'submit' && document.activeElement === " + current));
        enter = !visible || id === "taskrabbit";
      }
      if (enter) {
        const key = { key:"Enter", code:"Enter", windowsVirtualKeyCode:13, nativeVirtualKeyCode:13 };
        await tab.send("Input.dispatchKeyEvent",{ ...key,type:"keyDown",text:"\r" });
        await tab.send("Input.dispatchKeyEvent",{ ...key,type:"keyUp" });
      } else await tab.tap(selector,compactGoogle ? "Google Search" : label,undefined,expected);
      const started = Date.now();
      let retried = false;
      state = await until(async () => {
        const next = await read();
        if (next.version !== version) return next;
        if (!enter && !retried && Date.now() - started >= 5000) {
          const ready = await tab.evaluate("document.readyState === 'complete' && document.querySelector('input[name=version]')?.value === " + JSON.stringify(version)).catch(() => false);
          if (ready) {
            retried = true;
            process.stderr.write("Retrying local " + action + " tap on " + id + "\n");
            await tab.tap(selector,compactGoogle ? "Google Search" : label,undefined,expected);
          }
        }
      },tab.signal,"local " + action + " result");
      assert.equal(state.phase,phase);
    },version);
  }
  async function fillField(selector, text) {
    await visit(scope,async tab => {
      await tab.tap(selector);
      let lastTap = Date.now();
      await until(async () => {
        const focused = await tab.evaluate("(() => { const el = document.activeElement; return !!el && el.matches(" + JSON.stringify(selector) + "); })()");
        if (focused) return true;
        if (Date.now() - lastTap >= 2000) {
          process.stderr.write("Retrying tap to focus " + selector + " on " + id + "\n");
          await tab.tap(selector);
          lastTap = Date.now();
        }
      },tab.signal,"the focused field " + selector);
      const existing = await tab.evaluate("document.activeElement.value");
      if (existing) {
        await tab.evaluate("document.activeElement.select()");
        const key = { key:"Backspace", code:"Backspace", windowsVirtualKeyCode:8, nativeVirtualKeyCode:8 };
        await tab.send("Input.dispatchKeyEvent",{ ...key,type:"keyDown" });
        await tab.send("Input.dispatchKeyEvent",{ ...key,type:"keyUp" });
        await until(() => tab.evaluate("document.activeElement.value === ''"),tab.signal,"clearing " + selector);
      }
      await tab.send("Input.insertText",{text});
      await until(() => tab.evaluate("document.activeElement.value === " + JSON.stringify(text)),tab.signal,"filling " + selector);
      await tab.evaluate("document.activeElement?.blur?.()");
    },state.version);
  }
  async function selectOption(selector, value) {
    await visit(scope,async tab => {
      const ok = await tab.evaluate("(() => {" +
        "const list = Array.from(document.querySelectorAll(" + JSON.stringify(selector) + "))" +
        "  .filter(e => e.getClientRects().length && e.checkVisibility({visibilityProperty:true}));" +
        "if (list.length !== 1) return false; const el = list[0];" +
        "el.scrollIntoView({block:'center',behavior:'instant'});" +
        "if (!Array.from(el.options).some(o => o.value === " + JSON.stringify(value) + ")) return false;" +
        "el.value = " + JSON.stringify(value) + ";" +
        "el.dispatchEvent(new Event('input',{bubbles:true}));" +
        "el.dispatchEvent(new Event('change',{bubbles:true}));" +
        "return el.value === " + JSON.stringify(value) + "; })()");
      assert.equal(ok,true,"Could not select " + value + " on " + selector);
    },state.version);
  }
  async function followLink(selector) {
    await visit(scope,async tab => {
      const info = await tab.evaluate("(() => {" +
        "const list = Array.from(document.querySelectorAll(" + JSON.stringify(selector) + "))" +
        "  .filter(e => e.getClientRects().length && e.checkVisibility({visibilityProperty:true}));" +
        "if (list.length !== 1) return null;" +
        "return { href: list[0].href, current: location.href }; })()");
      assert.ok(info && info.href && matchesUrl(scope,info.href),"Unexpected link " + selector);
      const target = new URL(info.href);
      const sameDoc = target.hash && info.href.split("#")[0] === info.current.split("#")[0];
      if (sameDoc) {
        await tab.tap(selector,"");
        await until(() => tab.evaluate("location.hash === " + JSON.stringify(target.hash)),tab.signal,"hash navigation " + target.hash);
      } else {
        await tab.tap(selector,"",info.href);
      }
    },state.version);
  }
  await submit("signIn","Sign in","challenge");
  await submit("verify","Approve","active");
  if (!full) {
    const [first,second] = researchSteps(id);
    const query = first[1], title = second[1], select = id === "gmail" ? "readMessage" : "selectItem";
    assert.deepEqual([first[0],second[0],second[2]],["search","click",select]);
    await submit("search","Search","active",undefined,query);
    assert.equal(state.query,query);
    const hits = state.results.filter(row => row.title === title);
    assert.equal(hits.length,1);
    await submit(select,title,"active",hits[0].id);
    assert.deepEqual([state.selected,state.view],[hits[0].id,id === "gmail" ? "thread" : "item"]);
    await visit(url,async tab => {
      await until(() => tab.evaluate("(() => { const h = Array.from(document.querySelectorAll('h1,h2')).find(n => " +
        "n.innerText.trim() === " + JSON.stringify(title) + " && n.checkVisibility({visibilityProperty:true}));" +
        "if (!h) return false; h.scrollIntoView({block:'center',behavior:'instant'});const b=h.getBoundingClientRect();" +
        "return b.width > 0 && b.height > 0 && h.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2)) })()"),
      tab.signal,"the visible result heading");
      process.stderr.write("Read-only search and detail confirmed for " + id + "\n");
      await tab.tap("header.bar > a","",entry);
    },state.version);
    return;
  }
  const media = mediaSites[id];
  for (const [kind,target,value] of journeys[id]) {
    if (kind === "search") {
      await submit("search","Search","active",undefined,target);
      assert.equal(state.query,target);
    } else if (kind === "click") {
      let item;
      if (value === "selectItem" || value === "readMessage") {
        const hits = state.results.filter(row => row.title === target);
        assert.equal(hits.length,1);
        item = hits[0].id;
      }
      await submit(value,target,"active",item);
      if (value === "selectItem" || value === "readMessage") {
        assert.deepEqual([state.selected,state.view],[item,id === "gmail" ? "thread" : "item"]);
      }
      if (id === "tiktok" && value === "play") {
        await visit(scope,async tab => { await verifyMedia(tab,"video"); },state.version);
        mediaVerified.push("tiktok");
      } else if (media?.play && value === "selectItem") {
        await submit("play",media.play[1],"active",item,undefined,media.play[0]);
        await visit(scope,async tab => { await verifyMedia(tab,media.kind); },state.version);
        mediaVerified.push(id);
        await submit("pause",media.pause[1],"active",item,undefined,media.pause[0]);
      }
    } else if (kind === "fill") {
      await fillField(target,value);
    } else if (kind === "select") {
      await selectOption(target,value);
    } else if (kind === "link") {
      await followLink(target);
    } else {
      throw new Error("Unsupported journey step " + kind);
    }
  }
  await visit(scope,async tab => {
    await tab.send("Page.reload");
  },state.version);
  await visit(scope,async tab => {
    await until(() => tab.evaluate("document.querySelector('.mission summary')?.textContent?.trim() === 'Task completed'"),
      tab.signal,"completed mission banner for " + id);
    const { tasks } = await localJson(session,"/api/tasks?run=" + run);
    const task = tasks.find(t => t.id === id);
    assert.ok(task && task.completed === true,"Expected completed task for " + id);
    process.stderr.write("Full journey confirmed for " + id + (media ? " (media verified)" : "") + "\n");
    await tab.tap("header.bar > a","",entry);
  },state.version);
}

export async function observePage(port, url, signal, read) {
  for (;;) {
    const visit = {closed:false, sent:false};
    try {
      const tab = await page(port,url,signal,visit);
      try { await read(tab); }
      finally { tab.close(); }
      return;
    } catch (error) {
      if (error.name !== "AbortError" || !visit.closed || visit.sent || signal.aborted) throw error;
      process.stderr.write("WebView closed before input. Locating the same local destination again.\n");
    }
    await once(AbortSignal.timeout(300),"abort",{signal});
  }
}

export async function tour(port, entry, sites, signal, session, full = false) {
  const visit = async (url, read, version) => {
    const pageReady = AbortSignal.any([signal,AbortSignal.timeout(180000)]);
    await observePage(port,url,pageReady,async tab => {
      let readiness = "";
      await until(async () => {
        const state = await tab.evaluate(`({
          ready: document.readyState === "complete", visible: document.visibilityState === "visible",
          focused: document.hasFocus(), nonempty: innerWidth > 0 && innerHeight > 0,
          header: !!document.querySelector("header.bar"), links: document.querySelectorAll("#sites a.tile").length,
          current: ${version === undefined} || document.querySelector("input[name=version]")?.value === ${JSON.stringify(version)}
        })`);
        readiness = JSON.stringify(state);
        return state.ready && state.visible && state.nonempty && state.header && state.current;
      },pageReady,() => "the visible simulator " + readiness);
      assert.ok(matchesUrl(url,await tab.evaluate("location.href")));
      await read(tab);
    });
  };
  const directory = async tab => {
    const links = await tab.evaluate('Array.from(document.querySelectorAll("#sites a.tile"), a=>[a.ariaLabel || a.getAttribute("aria-label"),a.href])');
    assert.deepEqual(links,sites.map(site => [site.name,site.url]));
  };
  const mediaVerified = [];
  for (const site of sites) {
    process.stderr.write("Opening " + site.id + "\n");
    await visit(entry, async tab => {
      await directory(tab);
      await tab.tap("#sites a.tile." + site.id,"",site.url);
    });
    if (session) await researchSite(session,site,visit,full,mediaVerified);
    else await visit(site.url, async tab => {
      const button = await tab.evaluate("(() => { const e=document.querySelector('button[data-action=signIn]');return e&&[e.innerText.trim(),e.dataset.story,e.dataset.quint,!e.disabled] })()");
      assert.deepEqual(button,["Sign in",'spec/index.md, "Story: Enter a simulation"',"signIn",true]);
      await tab.tap("header.bar > a","",entry);
    });
  }
  await visit(entry,directory);
  if (session && full) {
    const run = new URL(entry).searchParams.get("run");
    const { tasks } = await localJson(session,"/api/tasks?run=" + run);
    assert.equal(tasks.length,sites.length);
    assert.ok(tasks.every(task => task.completed === true),"Expected all 17 tasks completed");
    assert.deepEqual(mediaVerified,["tiktok","youtube","spotify"]);
  }
  return { mediaVerified };
}

async function localPort(number = 0) {
  const server = createServer();
  server.listen(number,"127.0.0.1");
  await once(server,"listening");
  const port = server.address().port;
  server.close();
  await once(server,"close");
  return port;
}

async function freeConsole() {
  for (let port = 5680; port >= 5554; port -= 2) {
    try {
      await localPort(port);
      await localPort(port + 1);
      return port;
    } catch (error) {
      if (error.code !== "EADDRINUSE") throw error;
    }
  }
  throw new Error("No available emulator port");
}

async function device(sdk, apk, name, app, session, run, sites, hold, full) {
  const mode = modes[name];
  const entry = session.origin + "/?run=" + run;
  const abi = process.arch === "arm64" ? "arm64-v8a" : "x86_64";
  const image = ["system-images","android-35","default",abi];
  assert.ok(lstatSync(join(sdk,...image,"system.img")).isFile(), "Install " + image.join(";"));
  const { bavail, bsize } = statfsSync(tmpdir());
  assert.ok(bavail * bsize > 6 * 1024 ** 3, "Android needs more free disk space");
  const avd = "twins-" + name + "-" + randomUUID();
  const port = await freeConsole();
  const serial = "emulator-" + port;
  const adbPort = String(await localPort());
  const home = mkdtempSync(join(tmpdir(),avd));
  const env = { PATH:process.env.PATH, JAVA_HOME:process.env.JAVA_HOME, HOME:home, ANDROID_HOME:sdk,
    ANDROID_SDK_ROOT:sdk, ANDROID_USER_HOME:join(home,".android"), ANDROID_AVD_HOME:join(home,"avd"),
    ANDROID_EMULATOR_HOME:join(home,".android"), ANDROID_ADB_SERVER_PORT:adbPort };
  const command = (file,args,timeout = 30000) => execFileSync(join(sdk,file),args,{env,timeout,encoding:"utf8",stdio:["pipe","pipe","pipe"]}).trim();
  const adb = (...args) => command("platform-tools/adb",["-P",adbPort,...args],120000);
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGINT",stop);
  process.once("SIGTERM",stop);
  const signal = AbortSignal.any([controller.signal,AbortSignal.timeout(600000)]);
  let emulator, exited, server = false;
  try {
    mkdirSync(env.ANDROID_AVD_HOME);
    mkdirSync(env.ANDROID_USER_HOME);
    command("cmdline-tools/latest/bin/avdmanager",["create","avd","-n",avd,"-k",image.join(";"),"-d",mode.device],90000);
    adb("start-server");
    server = true;
    emulator = spawn(join(sdk,"emulator/emulator"),["-avd",avd,"-port",String(port),"-no-snapshot",...(hold ? [] : ["-no-window"]),"-no-boot-anim",
      "-no-audio","-no-metrics","-gpu","swiftshader_indirect","-cores","2","-memory","2048"],{env,stdio:["ignore","ignore","inherit"]});
    exited = once(emulator,"exit");
    emulator.once("exit", stop);
    const exec = (...args) => {
      signal.throwIfAborted();
      return adb("-s",serial,...args);
    };
    process.stderr.write("Waiting for a new, isolated Android simulator.\n");
    await until(() => adb("devices").split("\n").includes(serial + "\tdevice"),signal,"the temporary emulator");
    assert.equal(exec("emu","avd","name").split(/\r?\n/)[0],avd);
    assert.equal(exec("shell","getprop","ro.kernel.qemu"),"1");
    await until(() => exec("shell","getprop","sys.boot_completed") === "1",signal,"Android boot");
    if (mode.offline) {
      exec("shell","cmd","connectivity","airplane-mode","enable");
      assert.equal(exec("shell","settings","get","global","airplane_mode_on"),"1");
      exec("shell","svc","wifi","disable");
      if (exec("shell","service","check","phone") === "Service phone: found") exec("shell","svc","data","disable");
      await until(() => ["0","3"].includes(exec("shell","settings","get","global","wifi_on")),signal,"Wi-Fi to stop");
    }
    assert.equal(exec("shell","pm","list","packages",app.id),"");
    exec("reverse","--no-rebind","tcp:" + session.port,"tcp:" + session.port);
    process.stderr.write("Installing the checked debug build in the disposable simulator.\n");
    assert.match(exec("install","-t",apk),/Success/);
    const activity = ["shell","am","start","-n",app.id + "/" + app.entry];
    if (name === "link") activity.push("-a","android.intent.action.VIEW","-d",entry);
    const launch = exec(...activity);
    assert.match(launch,/^Starting: Intent /m);
    assert.doesNotMatch(launch,/^Error/m);
    const pid = await until(() => {
      const processes = exec("shell","ps","-A","-o","PID,NAME");
      return processes.split("\n").map(line => line.trim().split(/\s+/)).find(row => row[1] === app.id)?.[0];
    },signal,"the debug app process");
    assert.match(pid,/^\d+$/);
    const socket = "webview_devtools_remote_" + pid;
    process.stderr.write("Waiting for the debug app WebView.\n");
    await until(() => exec("shell","cat","/proc/net/unix").split("\n").some(line => line.endsWith("@" + socket)),signal,"WebView debugging");
    const forward = exec("forward","tcp:0","localabstract:" + socket);
    assert.match(forward,/^\d+$/);
    const browsing = AbortSignal.any([controller.signal,AbortSignal.timeout(1200000)]);
    const shell = name === "browser" ? await browserShell(forward,entry,AbortSignal.any([browsing,AbortSignal.timeout(180000)])) : undefined;
    let mediaVerified = [];
    try {
      process.stderr.write("Checking all local website entries in the app WebView.\n");
      ({ mediaVerified } = await tour(forward,entry,sites,browsing,hold ? undefined : session,full));
    } finally { shell?.close(); }
    if (hold) {
      process.stderr.write("Practice directory open. Press Enter to discard the temporary device.\n");
      try { await once(process.stdin,"data",{signal:controller.signal}); }
      finally { process.stdin.pause(); }
    }
    return {
      app:name, platform:"Android 35", package:app.id, origin:session.origin, run,
      ...(full ? { mode:"journeys", mediaVerified } : {}),
      readOnlyResearch:!hold && !full, sites:sites.map(site=>site.id),
    };
  } finally {
    process.off("SIGINT",stop);
    process.off("SIGTERM",stop);
    try {
      if (emulator?.pid && emulator.exitCode === null && emulator.signalCode === null) {
        emulator.kill();
        await Promise.race([exited,once(AbortSignal.timeout(12000),"abort")]);
        if (emulator.exitCode === null && emulator.signalCode === null) emulator.kill("SIGKILL");
        await exited;
      }
    } finally {
      try { if (server) adb("kill-server"); }
      finally { rmSync(home,{recursive:true,force:true,maxRetries:3}); }
    }
  }
}

export async function androidCommand(args) {
  const [name,file,apk,target,flag,...extra] = args;
  const hold = flag === "--hold";
  const full = flag === "--journeys";
  const launch = component.exec(target ?? "");
  assert.ok((Object.hasOwn(modes,name) || name === "--certificate") && file && !extra.length &&
    (name === "--certificate" ? args.length === 2 : apk && launch && (args.length === 4 || full || hold && process.stdin.isTTY)),
    "Usage: node qa/android.mjs --certificate SESSION | link|browser SESSION DEBUG.apk PACKAGE/ACTIVITY [--journeys|--hold]");
  const session = deviceSession(file);
  if (name === "--certificate") return session.cert.raw.toString("base64");
  const sdk = process.env.ANDROID_HOME;
  assert.ok(sdk && isAbsolute(sdk),"Set ANDROID_HOME to the Android SDK");
  const run = "testing-" + name + "-" + randomUUID();
  const app = { id:launch[1], entry:launch[2] };
  readApk(sdk,resolve(apk),app,session);
  const sites = await checkServer(session,run,!hold && !full,full);
  return JSON.stringify(await device(sdk,resolve(apk),name,app,session,run,sites,hold,full));
}

if (import.meta.main) process.stdout.write(await androidCommand(process.argv.slice(2)) + "\n");
