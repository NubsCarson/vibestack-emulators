import { createServer } from "node:http"
import { once } from "node:events"
import { parseArgs } from "node:util"
import { seedGithubWorld, seedGithubPopulation, registerProviderReply } from "./controls.vibe"
import { githubFake, releaseLimits, requestId } from "./github.vibe"
import { providerFake } from "./providers.vibe"

export const platformServices = Object.freeze({
  github: "GITHUB_API_BASE_URL",
  githubusercontent: "GITHUB_RAW_BASE_URL",
  orbio: "ORBIO_BASE_URL",
  surplusintelligence: "SURPLUS_BASE_URL"
})

const rawBase = "https://raw.githubusercontent.com"
const limit = 1024 * 1024
const reject = (error, status = 400) => Response.json({ ok:false,error }, { status })
const refusal = github => (error, status = 400, path = "") => github && !path.startsWith("/__control/")
  ? Response.json({ message:error,documentation_url:"https://docs.github.com/rest" }, { status,headers:{ "x-github-request-id":requestId() } })
  : reject(error,status)

function userCode(url, bytes) {
  if (url.searchParams.has("user_code")) return url.searchParams.get("user_code")
  const text = bytes.toString()
  if (!text.trimStart().startsWith("{")) return new URLSearchParams(text).get("user_code")
  const value = JSON.parse(text)?.user_code
  return typeof value === "string" ? value : null
}

function requestTarget(req, origin) {
  const { host, origin: source, referer, "sec-fetch-site": site } = req.headers
  const local = "http://" + host
  if (local !== origin && local !== origin.replace("127.0.0.1","localhost")) return
  const url = URL.parse(req.url, local)
  if (!req.url.startsWith("/") || req.url.startsWith("//") || url?.origin !== local ||
    (source !== undefined && source !== local) || (referer !== undefined && URL.parse(referer)?.origin !== local) ||
    (site !== undefined && site !== "none" && site !== "same-origin")) return
  if (url.pathname.startsWith("/__control/") && (source || referer || site)) return
  return url
}

async function readBody(req) {
  let length = 0
  const chunks = []
  for await (const bytes of req.iterator({ destroyOnReturn:false })) {
    length += bytes.length
    if (length > limit) return
    chunks.push(bytes)
  }
  return Buffer.concat(chunks)
}

function carry(url, namespace) {
  if (namespace === "default" || url.includes("{")) return url
  const hash = url.indexOf("#")
  const head = hash === -1 ? url : url.slice(0, hash)
  return head + (head.includes("?") ? "&" : "?") + "run=" + namespace + (hash === -1 ? "" : url.slice(hash))
}

function localUrl(key, value, origin, fronted) {
  if (value.startsWith(origin + "/"))
    return fronted && (key === "html_url" || key === "browser_download_url") ? "https://github.com" + value.slice(origin.length) : value
  if (value.startsWith(rawBase + "/")) return origin + "/__raw/" + value.slice(rawBase.length + 1)
  if (fronted) return /^https:\/\/(?:api\.)?github\.com\//.test(value) ? value : undefined
  if (value.startsWith("https://api.github.com/")) return origin + value.slice("https://api.github.com".length)
  if (value.startsWith("https://github.com/")) return origin + "/repos/" + value.slice("https://github.com/".length)
}

function localGithubJson(bytes, origin, namespace, fronted) {
  return JSON.stringify(JSON.parse(bytes), (key, value) => {
    if (typeof value !== "string" || key !== "url" && !key.endsWith("_url")) return value
    const local = localUrl(key, value, origin, fronted)
    return local === undefined ? value : carry(local, namespace)
  })
}

const behindFront = req => req.headers["x-forwarded-proto"] === "https" &&
  /^(?:api\.|uploads\.)?github\.com$|\.githubusercontent\.com$/.test(req.headers["x-forwarded-host"] ?? "")

async function answer(res, response, origin, localize, namespace, fronted, redirect) {
  const headers = {}
  for (const [key, value] of response.headers) {
    if (/^(?:x-ratelimit-\w+|x-request-id|x-si-[a-z-]+|x-github-[a-z-]+|x-(?:accepted-)?oauth-scopes|retry-after|etag|last-modified|content-type|content-disposition|content-security-policy)$/.test(key)) headers[key] = value
    if (key === "link") headers.link = value.replace(/<([^>]*)>/g, (whole, target) => URL.parse(target)?.origin === origin ? "<" + carry(target, namespace) + ">" : whole)
    const target = key === "location" ? URL.parse(value, origin) : null
    if (target?.origin === origin) headers.location = target.pathname.startsWith("/__release-assets/") ? value : carry(value, namespace)
    else if (target && redirect && /^https?:$/.test(target.protocol)) headers.location = target.href
  }
  const raw = Buffer.from(await response.arrayBuffer())
  const body = localize && raw.length && headers["content-type"]?.startsWith("application/json")
    ? localGithubJson(raw,origin,namespace,fronted) : raw
  if (body.length) headers["content-length"] = Buffer.byteLength(body)
  res.writeHead(response.status,headers)
  res.end(body)
}

function controls(service, namespace, run, req, body, path, reset) {
  const { github, provider } = run
  if (req.method === "GET" && path === "/__control/state")
    return Response.json({ ok:true,namespace,state:{ service,requests:run.requests } })
  if (req.method === "GET" && path === "/__control/calls")
    return Response.json({ ok:true,service,githubRequests:github?.requests ?? [],providerCalls:provider?.calls ?? [],
      unanswered:provider?.unanswered ?? [],unexpected:provider?.unexpected ?? [] })
  if (req.method !== "POST") return reject("Unknown control",404)
  const data = body.length ? JSON.parse(body) : {}
  if (!data || typeof data !== "object" || Array.isArray(data)) return reject("Expected an object")
  if (path === "/__control/reset") {
    reset()
    return Response.json({ ok:true,namespace })
  }
  if (path === "/__control/seed" && github) {
    const result = seedGithubWorld(github,data)
    return Response.json({ ...result,seeded:{ ...result.seeded,projects:0 } })
  }
  if (path === "/__control/clock" && github) {
    const seconds = data.advanceSeconds
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > 31536000) return reject("Advance the clock by 1 to 31536000 whole seconds")
    run.offset += seconds * 1000
    return Response.json({ ok:true,now:new Date(Date.now() + run.offset).toISOString() })
  }
  if (path === "/__control/reply" && provider)
    return Response.json({ ok:true,scripted:registerProviderReply(provider,data) })
  return reject("Unknown control",404)
}

export async function startPlatform(service, port = 0) {
  if (!Object.hasOwn(platformServices,service)) throw new Error("Choose a service: " + Object.keys(platformServices).join(", "))
  if (!Number.isInteger(port) || (port !== 0 && port < 1024) || port > 65535) throw new Error("Invalid port")
  const github = service === "github" || service === "githubusercontent"
  const refuse = refusal(github)
  const worlds = new Map()
  const assetStore = { bytes:releaseLimits.bytes,used:() => [...worlds.values()].reduce((sum,run) => sum + (run.github?.world.assetBytes() ?? 0),0) }
  const server = createServer(async (req,res) => {
    res.setHeader("cache-control","no-store")
    res.setHeader("content-security-policy","default-src 'none'; frame-ancestors 'none'; sandbox")
    res.setHeader("cross-origin-resource-policy","same-origin")
    res.setHeader("x-content-type-options","nosniff")
    let namespace = "default"
    const send = (response,localize = false) => answer(res,response,origin,localize,namespace,behindFront(req),path === "/login/oauth/authorize")
    let path = ""
    try {
      const url = requestTarget(req,origin)
      if (!url) return await send(refuse("Local requests only",403))
      path = url.pathname
      if (req.method === "GET" && path === "/health") return await send(Response.json({ok:true,service}))
      const header = req.headers["x-vibestack-namespace"]
      const names = url.searchParams.getAll("run")
      namespace = header ?? names[0] ?? "default"
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(namespace) || names.length > 1 || names.length && namespace !== names[0])
        return await send(refuse("Invalid namespace",400,path))
      url.searchParams.delete("run")
      if (path.startsWith("/login/") && !["/login/device","/login/device/code","/login/oauth/authorize","/login/oauth/access_token"].includes(path) || path === "/__control/webhook") return await send(refuse("Not Found",404,path))
      const bytes = await readBody(req)
      if (!bytes) {
        req.resume()
        return await send(refuse("Request too large",413,path))
      }
      const code = path === "/login/device" ? userCode(url,bytes) ?? "" : undefined
      const token = path.startsWith("/__release-assets/") ? path.slice(18) : undefined
      if (github && header === undefined && !names.length && (code !== undefined || token !== undefined)) {
        const holds = name => code === undefined ? worlds.get(name)?.github.signedAsset(token) : worlds.get(name)?.github.pendingDevice(code)
        namespace = holds("default") ? "default" : [...worlds.keys()].find(holds) ?? namespace
      }
      if (!worlds.has(namespace)) {
        if (worlds.size >= 64) return await send(refuse("Reset a run before starting another",429,path))
        const run = { requests:0,offset:0 }
        worlds.set(namespace,Object.assign(run,github
          ? { github:githubFake({ authority:origin,webAuthority:origin,releaseAssetsAuthority:origin + "/__release-assets",uploadsAuthority:origin + "/__uploads",assetStore,
            deviceVerificationUri:"https://github.com/login/device",now:() => Date.now() + run.offset }) } : { provider:providerFake() }))
        if (github) seedGithubPopulation(run.github)
      }
      const run = worlds.get(namespace)
      if (path.startsWith("/__control/"))
        return await send(controls(service,namespace,run,req,bytes,path,() => worlds.delete(namespace)))
      const raw = github && (service === "githubusercontent" || path.startsWith("/__raw/"))
      const base = raw ? rawBase : github ? origin
        : service === "orbio" ? "https://api.orbio.so" : "https://api.surplusintelligence.ai"
      const headers = new Headers()
      for (const key of ["accept","content-type","if-none-match","if-modified-since"]) {
        if (req.headers[key]) headers.set(key,req.headers[key])
      }
      if (github && req.headers.authorization) {
        if (!/^(?:(?:Bearer|token) local_gh[uso]_[a-f0-9-]{36}|Bearer [\w-]{1,512}\.[\w-]{1,2048}\.[\w-]{1,1024})$/i.test(req.headers.authorization))
          return await send(refuse("Bad credentials",401,path))
        headers.set("authorization",req.headers.authorization)
      }
      const target = base + (raw ? path.replace(/^\/__raw\//,"/") : path) + url.search
      const controller = new AbortController()
      res.once("close",() => controller.abort())
      const request = new Request(target, { method:req.method,headers,signal:controller.signal,
        body:req.method === "GET" || req.method === "HEAD" ? undefined : bytes })
      run.requests += 1
      const response = github ? await run.github.fetch(request) : await run.provider.handler(request)
      await send(response,github && !raw)
    } catch {
      if (!res.headersSent) await send(refuse("Invalid fixture or request",400,path))
      else res.destroy()
    }
  })
  server.listen(port,"127.0.0.1")
  await once(server,"listening")
  const actualPort = server.address().port
  const origin = "http://127.0.0.1:" + actualPort
  const stop = async () => {
    if (!server.listening) return
    const stopped = once(server,"close")
    server.close()
    server.closeAllConnections()
    await stopped
    worlds.clear()
  }
  return { service,origin,port:actualPort,stop }
}

if (import.meta.main) {
  const {values} = parseArgs({options:{service:{type:"string"},port:{type:"string"}}})
  const service = await startPlatform(values.service,Number(values.port ?? process.env.PORT ?? 0))
  process.stdout.write(service.service + " · " + service.origin + "\n")
  for (const signal of ["SIGINT","SIGTERM"]) process.once(signal,() => void service.stop())
}
