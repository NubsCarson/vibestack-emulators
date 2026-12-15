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
import { journeys } from "./practice-actions.mjs";

const apps = {
  alpha: { id: "ai.alphacompute.native.browser.twins", entry: "ai.alphacompute.nativeapp.browser.BrowserActivity" },
  grace: { id: "technology.graceful.grace", entry: ".MainActivity" },
};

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

async function checkServer(session, run, research) {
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
  const resource = app === apps.grace ? "network_security" : "twins_network_security";
  const manifest = tool("aapt","dump","xmltree",apk,"AndroidManifest.xml");
  const table = tool("aapt2","dump","resources",apk);
  const policy = /android:networkSecurityConfig\([^)]+\)=@(0x[\da-f]+)/.exec(manifest)?.[1];
  const config = /^ {4}resource (0x[\da-f]+) xml\/(twins_network_security|network_security)\n((?: {6}[^\n]+\n)*)/gm;
  const entries = [...table.matchAll(config)].filter(row => row[2] === resource);
  assert.equal(entries.length,1);
  assert.ok(policy && entries[0][1] === policy && entries[0][3].trim() === "() (file) res/xml/" + resource + ".xml type=XML");
  const issuer = /^ {4}resource (0x[\da-f]+) raw\/twins_test_ca\n((?: {6}[^\n]+\n)*)/m.exec(table);
  assert.ok(issuer && issuer[2].trim() === "() (file) res/raw/twins_test_ca.pem", "Missing simulator CA resource");
  const ca = issuer[1];
  const xml = tool("aapt","dump","xmltree",apk,"res/xml/" + resource + ".xml").trim().replace(/ \(line=\d+\)$/gm,"");
  assert.equal(xml,[
    "E: network-security-config",
    "  E: base-config",
    "    A: cleartextTrafficPermitted=(type 0x12)0x0",
    ...(app === apps.grace ? ["    E: trust-anchors"] : []),
    "  E: domain-config",
    "    A: cleartextTrafficPermitted=(type 0x12)0x0",
    "    E: domain",
    "      A: includeSubdomains=(type 0x12)0x0",
    '      C: "127.0.0.1"',
    "    E: trust-anchors",
    "      E: certificates",
    "        A: src=@" + ca,
  ].join("\n"),"Unexpected simulator trust or cleartext policy");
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
  let observed = "";
  return await until(async () => {
    const response = await fetch("http://" + endpoint + "/json", {signal,redirect:"error"});
    const pages = (await response.json()).filter(t => t.type === "page");
    const matchingOrigin = pages.filter(t => URL.parse(t.url)?.origin === new URL(expected).origin);
    const matches = pages.filter(t => t.url === expected && visibleTarget(t));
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
  const evaluate = async expression => {
    const { result, exceptionDetails } = await send("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});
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
        "const center = () => {const b=e.getBoundingClientRect(),x=b.left+b.width/2,y=b.top+b.height/2;" +
        "return e.isConnected && e.contains(document.elementFromPoint(x,y)) ? {x,y} : null};" +
        "if(!center()) e.scrollIntoView({block:'center',behavior:'instant'});" +
        "return new Promise(done => requestAnimationFrame(() => done(center() || 1)))})()");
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

async function graceInternet(port, entry, signal) {
  process.stderr.write("Locating the Grace WebView.\n");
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
    },signal,() => "Grace Home " + status);
    process.stderr.write("Opening Internet from Grace Home " + status + "\n");
    await shell.tap('button[aria-label="Internet"]:enabled');
    await shell.tap('input[aria-label="Address"]');
    await until(() => shell.evaluate('document.activeElement.matches(\'input[aria-label="Address"]\')'),signal,"the focused address bar");
    process.stderr.write("Entering the local directory in the Grace address bar.\n");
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

function validControl(node, action) {
  const form = node.form ?? node.ownerDocument.getElementById(node.dataset.submit);
  if (!form || form.method !== "post" || form.action !== node.ownerDocument.location.href ||
    node.disabled || node.hasAttribute("formaction") || node.hasAttribute("formmethod") ||
    node.hasAttribute("formtarget") || node.target || form.target ||
    (node.tagName === "A" && node.getAttribute("href") !== "#" + form.id)) return false;
  return node.dataset.story === 'spec/index.md, "Story: ' + action.story + '"' &&
    node.dataset.quint === action.id && node.dataset.action === action.id &&
    form.elements.namedItem("operation")?.value === action.id && form.elements.namedItem("version")?.value === action.version &&
    (!action.item || form.elements.namedItem("item")?.value === action.item);
}

// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Exchange messages"
async function researchSite(session,site,visit) {
  const { id, url, search } = site;
  const { searchParams } = new URL(url);
  const run = searchParams.get("run");
  const [first,second] = id === "craigslist" ? [["search","bicycle"],["click","City bicycle, 54 cm","selectItem"]] : journeys[id];
  const query = first[1], title = second[1], select = id === "gmail" ? "readMessage" : "selectItem";
  assert.deepEqual([first[0],second[0],second[2]],["search","click",select]);
  const read = async () => {
    const state = await localJson(session,"/api/" + id + "/state?run=" + run);
    assert.deepEqual([state.site,state.run,state.readOnly,state.receipts],[id,run,true,[]]);
    return state;
  };
  let state = await read();
  assert.deepEqual([state.phase,state.version],["guest","0"]);
  async function submit(action,label,story,phase,item) {
    const { version } = state;
    const expected = {id:action,story,version,item};
    const selector = (action === "search" ? '[role="search"] ' : "") + (id === "craigslist" && action === "selectItem" ? "a" : "button") +
      '[data-action="' + action + '"]' + (action === "verify" ? '[name=approved][value=true]' : "");
    await visit(url,async tab => {
      let enter = false;
      if (action === "search") {
        const field = '[role="search"] :is(input,textarea)[name="' + search.field + '"]:not([type="hidden"])';
        const current = "document.querySelector(" + JSON.stringify(field) + ")";
        if (id === "tiktok" && !await tab.evaluate(current + ".checkVisibility({visibilityProperty:true})"))
          await tab.tap('button[data-e2e="nav-search"][role="searchbox"]',"Search");
        await tab.tap(field,search.label);
        await until(() => tab.evaluate("document.activeElement === " + current),tab.signal,"the focused search field");
        const button = "document.querySelector(" + JSON.stringify(selector) + ")";
        assert.ok(await tab.evaluate("(() => {const q = " + current + ", b = " + button + ";" +
          "return q.form === b.form && q.value === '' && ['textarea','text','search'].includes(q.type) && " +
          "q.getAttribute('aria-label') === " + JSON.stringify(search.label) + " && (" + validControl + ")(b," + JSON.stringify(expected) + ")})()"));
        await tab.send("Input.insertText",{text:query});
        await until(() => tab.evaluate(current + ".value === " + JSON.stringify(query)),tab.signal,"the search query");
        enter = !await tab.evaluate(button + ".checkVisibility({visibilityProperty:true})");
      }
      if (enter) {
        assert.ok(["spotify","youtube"].includes(id), "Search control unexpectedly hidden");
        const key = { key:"Enter", code:"Enter", windowsVirtualKeyCode:13, nativeVirtualKeyCode:13 };
        await tab.send("Input.dispatchKeyEvent",{ ...key,type:"keyDown",text:"\r" });
        await tab.send("Input.dispatchKeyEvent",{ ...key,type:"keyUp" });
      } else await tab.tap(selector,label,undefined,expected);
      state = await until(async () => {
        const next = await read();
        return next.version !== version && next;
      },tab.signal,"local " + action + " result");
      assert.equal(state.phase,phase);
    },version);
  }
  await submit("signIn","Sign in","Enter a simulation","challenge");
  await submit("verify","Approve","Enter a simulation","active");
  await submit("search","Search","Find and select","active");
  assert.equal(state.query,query);
  const hits = state.results.filter(row => row.title === title);
  assert.equal(hits.length,1);
  await submit(select,title,id === "gmail" ? "Exchange messages" : "Find and select","active",hits[0].id);
  assert.deepEqual([state.selected,state.view],[hits[0].id,id === "gmail" ? "thread" : "item"]);
  await visit(url,async tab => {
    await until(() => tab.evaluate("(() => { const h = Array.from(document.querySelectorAll('h1,h2')).find(n => " +
      "n.innerText.trim() === " + JSON.stringify(title) + " && n.checkVisibility({visibilityProperty:true}));" +
      "if (!h) return false; h.scrollIntoView({block:'center',behavior:'instant'});const b=h.getBoundingClientRect();" +
      "return b.width > 0 && b.height > 0 && h.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2)) })()"),
    tab.signal,"the visible result heading");
    process.stderr.write("Read-only search and detail confirmed for " + id + "\n");
    await tab.tap("header.bar > a","",session.origin + "/?run=" + run);
  },state.version);
}

export async function observePage(port, url, signal, read) {
  await until(async () => {
    const visit = {closed:false, sent:false};
    try {
      const tab = await page(port,url,signal,visit);
      try { await read(tab); }
      finally { tab.close(); }
      return true;
    } catch (error) {
      if (error.name !== "AbortError" || !visit.closed || visit.sent || signal.aborted) throw error;
      process.stderr.write("WebView closed before input. Locating the same local destination again.\n");
    }
  }, signal, "a stable WebView before input");
}

async function tour(port, entry, sites, signal, session) {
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
      assert.equal(await tab.evaluate("location.href"),url);
      await read(tab);
    });
  };
  const directory = async tab => {
    const links = await tab.evaluate('Array.from(document.querySelectorAll("#sites a.tile"), a=>[a.ariaLabel || a.getAttribute("aria-label"),a.href])');
    assert.deepEqual(links,sites.map(site => [site.name,site.url]));
  };
  for (const site of sites) {
    process.stderr.write("Opening " + site.id + "\n");
    await visit(entry, async tab => {
      await directory(tab);
      await tab.tap("#sites a.tile." + site.id,"",site.url);
    });
    if (session) await researchSite(session,site,visit);
    else await visit(site.url, async tab => {
      const button = await tab.evaluate("(() => { const e=document.querySelector('button[data-action=signIn]');return e&&[e.innerText.trim(),e.dataset.story,e.dataset.quint,!e.disabled] })()");
      assert.deepEqual(button,["Sign in",'spec/index.md, "Story: Enter a simulation"',"signIn",true]);
      await tab.tap("header.bar > a","",entry);
    });
  }
  await visit(entry,directory);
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

async function device(sdk, apk, name, session, run, sites, hold) {
  const app = apps[name];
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
    command("cmdline-tools/latest/bin/avdmanager",["create","avd","-n",avd,"-k",image.join(";"),"-d",name === "grace" ? "pixel_tablet" : "pixel_6"],90000);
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
    if (name === "alpha") {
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
    if (name === "alpha") activity.push("-a","android.intent.action.VIEW","-d",entry);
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
    const shell = name === "grace" ? await graceInternet(forward,entry,AbortSignal.any([browsing,AbortSignal.timeout(180000)])) : undefined;
    try {
      process.stderr.write("Checking all local website entries in the app WebView.\n");
      await tour(forward,entry,sites,browsing,hold ? undefined : session);
    } finally { shell?.close(); }
    if (hold) {
      process.stderr.write("Practice directory open. Press Enter to discard the temporary device.\n");
      try { await once(process.stdin,"data",{signal:controller.signal}); }
      finally { process.stdin.pause(); }
    }
    return { app:name, platform:"Android 35", package:app.id, origin:session.origin, run, readOnlyResearch:!hold, sites:sites.map(site=>site.id) };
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
  const [name,file,apk,hold,...extra] = args;
  assert.ok((Object.hasOwn(apps,name) || name === "--certificate") && file && !extra.length &&
    (name === "--certificate" ? args.length === 2 : apk && (args.length === 3 || hold === "--hold" && process.stdin.isTTY)),
    "Usage: node qa/android.mjs --certificate SESSION | alpha|grace SESSION DEBUG.apk [--hold]");
  const session = deviceSession(file);
  if (name === "--certificate") return session.cert.raw.toString("base64");
  const sdk = process.env.ANDROID_HOME;
  assert.ok(sdk && isAbsolute(sdk),"Set ANDROID_HOME to the Android SDK");
  const run = "testing-" + name + "-" + randomUUID();
  readApk(sdk,resolve(apk),apps[name],session);
  const sites = await checkServer(session,run,!hold);
  return JSON.stringify(await device(sdk,resolve(apk),name,session,run,sites,hold));
}

if (import.meta.main) process.stdout.write(await androidCommand(process.argv.slice(2)) + "\n");
