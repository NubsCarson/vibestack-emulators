// spec/index.md, "Story: Enter a simulation"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { createPublicKey, verify } from "node:crypto"
import { createInterface } from "node:readline"
import { test, expect } from "vitest"
import { startProvider } from "../emulators/providers.ts"

test.each(["google","grocery","rides","cartesia","google-places","openai","cerebras","cloudflare-ai","anthropic"])(
  "start %s, use a synthetic API and reset its namespace", async id => {
    const adapter = await startProvider(id)
    try {
      expect(adapter.origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
      const call = (path: string, data?: object, ns = "desk", method = data ? "POST" : "GET") => fetch(adapter.origin + path,{
        redirect:"manual", method,
        headers:{
          "content-type":"application/json",
          "x-vibestack-namespace":ns,
          "x-goog-fieldmask":"places.id,places.displayName",
          "x-goog-api-key":"demo-only",
          "cartesia-version":"2026-08-14",
          ...(id === "anthropic" ? {"x-api-key":"sim-anthropic-api-key","anthropic-version":"2023-06-01"} : {}),
          authorization:id === "google" ? "Bearer ya29.emu-default-token" : "Bearer demo-only"
        },
        ...(data ? { body:JSON.stringify(data) } : {})
      })
      const json = async (path:string, data?:object) => {
        const response = await call(path,data)
        const body = await response.json()
        expect(response.status,JSON.stringify(body)).toBe(200)
        return body
      }
      expect((await call("/__control/state")).status).toBe(200)
      const before = structuredClone(adapter.getState("desk"))
      if (id === "google") {
        expect(await json("/gmail/v1/users/me/messages")).toMatchObject({messages:[{id:"m1"}]})
        expect(await json("/gmail/v1/users/me/messages/m1")).toMatchObject({threadId:"t1"})
        expect(await json("/calendar/v3/calendars/primary/events")).toMatchObject({items:[{id:"planning"}]})
        const fail = async (path:string, status:number, reason:string, data?:object, method?:string) => {
          const response = await call(path,data,"desk",method)
          expect(response.status,path).toBe(status)
          expect(await response.json()).toMatchObject({error:{code:status,errors:[{domain:"global",reason}]}})
        }
        const email = "riley@example.test"
        const cal = "/calendar/v3/calendars/"
        const list = "/calendar/v3/users/me/calendarList"
        const entry = {kind:"calendar#calendarListEntry",id:email,summary:email,timeZone:"UTC",accessRole:"owner",primary:true,selected:true}
        expect(await json(list + "?minAccessRole=owner&maxResults=1")).toEqual({kind:"calendar#calendarList",etag:expect.any(String),items:[expect.objectContaining(entry)]})
        expect(await json(list + "/primary")).toMatchObject(entry)
        expect(await json(list + "/" + encodeURIComponent(email))).toMatchObject(entry)
        await fail(list + "?minAccessRole=admin",400,"invalid")
        await fail(list + "/other%40example.test",404,"notFound")
        const other = cal + "other%40example.test/events"
        await fail(other,404,"notFound")
        await fail(other,404,"notFound",{summary:"Elsewhere"})
        await fail(other + "/planning",404,"notFound")
        await fail(cal + "primary/events/missing",404,"notFound")
        const seeded = await json(cal + encodeURIComponent(email) + "/events/planning")
        expect(seeded).toMatchObject({kind:"calendar#event",id:"planning",htmlLink:expect.stringMatching(/^https:\/\/www\.google\.com\/calendar\/event\?eid=[\w-]+$/)})
        expect(seeded).not.toHaveProperty("calendarId")
        expect((await json(cal + "primary/events/planning")).htmlLink).toBe(seeded.htmlLink)
        const mark = new Date().toISOString()
        const review = {
          summary:"Review",location:"Room 2",visibility:"private",transparency:"transparent",colorId:"5",
          attendees:[{email:"maya@lantern.test"}],reminders:{useDefault:false,overrides:[{method:"popup",minutes:5}]},
          start:{dateTime:"2026-12-15T10:00:00Z"},end:{dateTime:"2026-12-15T11:00:00Z"},
          conferenceData:{createRequest:{requestId:"review-1",conferenceSolutionKey:{type:"hangoutsMeet"}}}
        }
        await fail(cal + "primary/events",400,"invalid",{...review,visibility:"secret"})
        await fail(cal + "primary/events",400,"invalid",{...review,colorId:"12"})
        await fail(cal + "primary/events?conferenceDataVersion=1",400,"invalid",
          {...review,conferenceData:{createRequest:{requestId:"review-0",conferenceSolutionKey:{type:"addOn"}}}})
        const plain = await json(cal + "primary/events",review)
        expect(plain).toMatchObject({
          kind:"calendar#event",visibility:"private",transparency:"transparent",colorId:"5",location:"Room 2",
          attendees:[{email:"maya@lantern.test"}],reminders:{useDefault:false,overrides:[{method:"popup",minutes:5}]}
        })
        for (const field of ["calendarId","conferenceData","hangoutLink"]) expect(plain).not.toHaveProperty(field)
        const meet = await json(cal + "primary/events?conferenceDataVersion=1",review)
        expect(meet.hangoutLink).toMatch(/^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/)
        expect(meet.conferenceData).toMatchObject({
          createRequest:{requestId:"review-1",conferenceSolutionKey:{type:"hangoutsMeet"},status:{statusCode:"success"}},
          entryPoints:[{entryPointType:"video",uri:meet.hangoutLink}],conferenceSolution:{key:{type:"hangoutsMeet"},name:"Google Meet"}
        })
        expect(await json(cal + "primary/events/" + meet.id)).toMatchObject({hangoutLink:meet.hangoutLink})
        const ids = async (query:string) => (await json(cal + "primary/events?" + query)).items.map((item:{id:string,status:string}) => item.id + ":" + item.status)
        const since = "updatedMin=" + encodeURIComponent(mark)
        expect(await ids(since)).toEqual([plain.id + ":confirmed",meet.id + ":confirmed"])
        expect(await ids("updatedMin=2999-01-01T00%3A00%3A00Z")).toEqual([])
        await fail(cal + "primary/events?updatedMin=yesterday",400,"invalid")
        expect((await call(cal + "primary/events/" + plain.id,undefined,"desk","DELETE")).status).toBe(204)
        expect(await ids("")).toEqual(["planning:confirmed",meet.id + ":confirmed"])
        expect(await ids("showDeleted=true")).toEqual(["planning:confirmed",plain.id + ":cancelled",meet.id + ":confirmed"])
        expect(await ids(since)).toEqual([plain.id + ":cancelled",meet.id + ":confirmed"])
        expect(await json(cal + "primary/events/" + plain.id)).toMatchObject({status:"cancelled"})
        await fail(cal + "primary/events/" + plain.id,410,"deleted",undefined,"DELETE")
        const series = await json(cal + "primary/events",{id:"series1",summary:"Standup",recurrence:["RRULE:FREQ=DAILY;COUNT=3"],
          start:{dateTime:"2026-12-15T10:00:00Z"},end:{dateTime:"2026-12-15T10:30:00Z"}})
        const stamp = (day:number) => series.id + "_202612" + String(day) + "T100000Z"
        const runs = async (query:string) => (await ids(query)).filter((item:string) => item.startsWith(series.id))
        expect((await call(cal + "primary/events/" + stamp(16),undefined,"desk","DELETE")).status).toBe(204)
        expect(await runs("")).toEqual([series.id + ":confirmed",stamp(16) + ":cancelled"])
        expect(await runs("singleEvents=true&orderBy=startTime")).toEqual([stamp(15) + ":confirmed",stamp(17) + ":confirmed"])
        const ended = new Date().toISOString()
        expect((await call(cal + "primary/events/" + series.id,undefined,"desk","DELETE")).status).toBe(204)
        const cancelled = [15,16,17].map((day) => stamp(day) + ":cancelled")
        expect(await runs("singleEvents=true&showDeleted=true&orderBy=startTime")).toEqual(cancelled)
        expect(await runs("singleEvents=true&orderBy=startTime&updatedMin=" + encodeURIComponent(ended))).toEqual(cancelled)
        expect(await runs("singleEvents=true")).toEqual([])
        expect(await runs("")).toEqual([stamp(16) + ":cancelled"])
        expect(await runs("showDeleted=true")).toEqual([series.id + ":cancelled",stamp(16) + ":cancelled"])
        expect(await json(cal + "primary/events/" + stamp(15))).toMatchObject({status:"cancelled",recurringEventId:series.id})
        expect((await call("/o/oauth2/v2/auth?redirect_uri=https%3A%2F%2Fexample.invalid%2F")).status).toBe(400)
        const raw = Buffer.from("To: maya@lantern.test\r\nSubject: Rehearsal\r\n\r\nSee you there.").toString("base64url")
        expect(await json("/gmail/v1/users/me/messages/send",{raw})).toHaveProperty("id")
      } else if (id === "grocery") {
        expect(await json("/v1/orders")).toHaveProperty("orders")
        const link = await json("/idp/v1/products/products_link",{title:"Test basket",line_items:[{name:"Oats",quantity:2,unit:"cup"}]})
        expect(link).toMatchObject({item_count:1,products_link_url:adapter.origin+"/store/shopping_lists/"+link.id})
        const page = await fetch(link.products_link_url,{redirect:"error"})
        expect([page.status,page.headers.get("content-type")]).toEqual([200,expect.stringContaining("text/html")])
        expect(await page.text()).toMatch(/<h1>Test basket<\/h1>.*Oats.*2 cup/)
        const gone = await fetch(adapter.origin+"/store/shopping_lists/ic-link-unknown",{redirect:"error"})
        expect(gone.status).toBe(404)
        await gone.body?.cancel()
      } else if (id === "rides") {
        expect((await call("/v1/quotes",{})).status).toBe(400)
        expect(await json("/v1/quotes",{pickup:{latitude:37,longitude:-122},dropoff:{latitude:38,longitude:-122}})).toMatchObject({fareCents:2450})
        await rideJourney(call,json)
      } else if (id === "cartesia") {
        expect(await json("/voices")).toHaveProperty("data")
        const wav = await call("/tts/bytes",{model_id:"sonic-3.6",voice:{id:"voice-1"},transcript:"Synthetic voice sample",
          output_format:{container:"wav"}})
        expect(wav.status).toBe(200)
        expect(Buffer.from(await wav.arrayBuffer()).subarray(0,4).toString()).toBe("RIFF")
        await voiceJourney(adapter.origin,call)
      } else if (id === "google-places") {
        expect(await json("/v1/places:searchText",{textQuery:"plumber"})).toMatchObject({places:expect.arrayContaining([expect.objectContaining({id:"place-riverview-plumbing"})])})
      } else if (id === "anthropic") {
        await anthropicJourney(adapter.origin,call,json)
      } else {
        const route = id === "cloudflare-ai" ? "/client/v4/accounts/demo/ai/v1/chat/completions" : "/v1/chat/completions"
        expect(await json(route,{model:"demo",messages:[{role:"user",content:"Hello"}]})).toHaveProperty("choices")
        await inferenceJourney(id,route,call,json)
      }
      const history = await json("/__control/requests")
      expect(history).toMatchObject({requests:expect.arrayContaining([expect.objectContaining({namespace:"desk"})])})
      expect(JSON.stringify(history)).not.toContain("demo-only")
      expect(JSON.stringify(history)).not.toContain("emu-default-token")
      expect(JSON.stringify(history)).not.toContain("sim-anthropic-api-key")
      expect(adapter.getState("desk")).not.toEqual(before)
      expect(adapter.getState("other")).toEqual(before)
      expect((await call("/__control/reset",{})).status).toBe(200)
      expect(adapter.getState("desk")).toEqual(before)
    } finally { await adapter.stop() }
  },30000)

test("Google sign-in issues verifiable ID tokens, honours consent and scopes refresh to the original grant", async () => {
  const google = await startProvider("google")
  try {
    const call = (path:string, init:RequestInit = {}) => fetch(google.origin + path,{redirect:"manual",...init,
      headers:{"x-vibestack-namespace":"oidc",...init.headers}})
    const form = (path:string, data:Record<string,string>) => call(path,{method:"POST",body:new URLSearchParams(data),
      headers:{"content-type":"application/x-www-form-urlencoded"}})
    const discovery = await (await call("/.well-known/openid-configuration")).json()
    expect(discovery).toMatchObject({issuer:google.origin,jwks_uri:google.origin+"/oauth2/v3/certs",
      id_token_signing_alg_values_supported:["RS256"]})
    const { keys:[jwk] } = await (await call("/oauth2/v3/certs")).json()
    expect(jwk).toMatchObject({kty:"RSA",alg:"RS256",use:"sig",e:"AQAB",kid:expect.stringMatching(/^[0-9a-f]{40}$/)})
    const claimsOf = (token:string) => {
      const [header,payload,signature] = token.split(".")
      expect(JSON.parse(Buffer.from(header,"base64url").toString())).toMatchObject({alg:"RS256",kid:jwk.kid})
      expect(verify("RSA-SHA256",Buffer.from(header+"."+payload),createPublicKey({key:jwk,format:"jwk"}),Buffer.from(signature,"base64url"))).toBe(true)
      expect(verify("RSA-SHA256",Buffer.from(header+"."+payload+"x"),createPublicKey({key:jwk,format:"jwk"}),Buffer.from(signature,"base64url"))).toBe(false)
      return JSON.parse(Buffer.from(payload,"base64url").toString())
    }
    const authorize = (params:Record<string,string>) => call("/o/oauth2/v2/auth?" + new URLSearchParams(params))
    const request = {client_id:"local-app.apps.googleusercontent.com",redirect_uri:"https://localhost:8443/callback",
      response_type:"code",scope:"openid email profile https://www.googleapis.com/auth/gmail.readonly",state:"st-1",nonce:"n-1"}
    expect((await authorize({...request,redirect_uri:"https://127.0.0.1.example.invalid/callback"})).status).toBe(400)
    const signedIn = await authorize({...request,login_hint:"Avery@example.test"})
    expect(signedIn.status).toBe(302)
    const callback = new URL(signedIn.headers.get("location") ?? "")
    expect(callback.origin + callback.pathname).toBe("https://localhost:8443/callback")
    expect(callback.searchParams.get("state")).toBe("st-1")
    const issued = await (await form("/token",{grant_type:"authorization_code",code:callback.searchParams.get("code") ?? "",
      client_id:request.client_id,redirect_uri:request.redirect_uri})).json()
    expect(issued).toMatchObject({token_type:"Bearer",scope:request.scope,refresh_token:expect.any(String)})
    const now = Date.now() / 1000
    expect(claimsOf(issued.id_token)).toMatchObject({iss:google.origin,aud:request.client_id,email:"avery@example.test",
      email_verified:true,name:"Avery Stone",nonce:"n-1",sub:expect.stringMatching(/^\d{21}$/),picture:expect.stringMatching(/^http:\/\/.+\/a\/\d{21}=s96-c$/),
      iat:expect.toSatisfy((t:number) => Math.abs(t - now) < 60),exp:expect.toSatisfy((t:number) => t > now)})
    const userinfo = await call("/oauth2/v2/userinfo",{headers:{authorization:"Bearer " + issued.access_token}})
    const { sub, picture } = claimsOf(issued.id_token)
    expect(await userinfo.json()).toEqual({id:sub,email:"avery@example.test",verified_email:true,
      name:"Avery Stone",given_name:"Avery",family_name:"Stone",picture})
    const avatar = await fetch(picture)
    expect(avatar.status).toBe(200)
    expect(avatar.headers.get("content-type")).toBe("image/png")
    expect([...new Uint8Array(await avatar.arrayBuffer()).subarray(0,4)]).toEqual([0x89,0x50,0x4e,0x47])
    expect((await fetch(picture.replace(sub,"1".repeat(21)))).status).toBe(404)
    expect((await call("/oauth2/v2/userinfo")).status).toBe(401)
    const refreshed = await (await form("/token",{grant_type:"refresh_token",refresh_token:issued.refresh_token,client_id:request.client_id})).json()
    expect(refreshed).toMatchObject({scope:request.scope,access_token:expect.stringMatching(/^ya29\./)})
    expect(refreshed).not.toHaveProperty("refresh_token")
    expect(claimsOf(refreshed.id_token)).toMatchObject({aud:request.client_id,email:"avery@example.test"})
    expect(claimsOf(refreshed.id_token)).not.toHaveProperty("nonce")
    const unknown = await form("/token",{grant_type:"refresh_token",refresh_token:"1//unknown",client_id:request.client_id})
    expect(unknown.status).toBe(400)
    expect(await unknown.json()).toMatchObject({error:"invalid_grant"})
    expect((await form("/revoke",{token:issued.refresh_token})).status).toBe(200)
    expect((await form("/token",{grant_type:"refresh_token",refresh_token:issued.refresh_token})).status).toBe(400)
    const chooser = await authorize({...request,login_hint:"nobody@example.test"})
    expect(chooser.status).toBe(200)
    expect(await chooser.text()).toContain("Choose an account")
    const consent = await authorize({...request,prompt:"consent"})
    expect(consent.status).toBe(200)
    expect(await consent.text()).toMatch(/<button name="decision" value="deny">Deny<\/button>.*<button name="decision" value="allow">Allow<\/button>/)
    const decide = (decision:string) => form("/o/oauth2/v2/auth",{...request,login_hint:"riley@example.test",decision})
    const denied = new URL((await decide("deny")).headers.get("location") ?? "")
    expect(Object.fromEntries(denied.searchParams)).toEqual({error:"access_denied",state:"st-1"})
    const allowed = new URL((await decide("allow")).headers.get("location") ?? "")
    const riley = await (await form("/token",{code:allowed.searchParams.get("code") ?? "",client_id:request.client_id})).json()
    expect(claimsOf(riley.id_token)).toMatchObject({email:"riley@example.test",nonce:"n-1"})
  } finally { await google.stop() }
},30000)

test("Gmail search understands dates, OR and grouping, and history expires past its retained window", async () => {
  const google = await startProvider("google")
  try {
    const call = (path:string, data?:object) => fetch(google.origin + path,{method:data ? "POST" : "GET",
      headers:{"content-type":"application/json","x-vibestack-namespace":"mailbox",authorization:"Bearer ya29.emu-default-token"},
      ...(data ? {body:JSON.stringify(data)} : {})})
    expect((await call("/__control/reset",{clearMessages:true})).status).toBe(200)
    const day = 86400000
    const inject = async (subject:string, age:number, labels = ["INBOX","UNREAD"], from = "maya@example.test", to = "me@example.test") =>
      (await (await call("/__control/inject",{from,to,subject,text:subject,receivedAt:Date.now() - age * day,labels})).json()).id
    const recent = await inject("aurora",2)
    const read = await inject("comet",3,["INBOX"])
    const old = await inject("eclipse",60)
    const search = async (q:string) => ((await (await call("/gmail/v1/users/me/messages?q=" + encodeURIComponent(q))).json()).messages ?? [])
      .map((m:{id:string}) => m.id).sort()
    const ymd = (age:number) => new Date(Date.now() - age * day).toISOString().slice(0,10).replaceAll("-","/")
    expect(await search("is:unread newer_than:7d")).toEqual([recent])
    expect(await search("newer_than:7d")).toEqual([recent,read].sort())
    expect(await search("older_than:1m")).toEqual([old])
    expect(await search("older_than:1y")).toEqual([])
    expect(await search("after:" + ymd(10))).toEqual([recent,read].sort())
    expect(await search("before:" + ymd(10))).toEqual([old])
    expect(await search("after:" + String(Math.floor((Date.now() - 10 * day) / 1000)))).toEqual([recent,read].sort())
    expect(await search("subject:aurora OR subject:eclipse")).toEqual([recent,old].sort())
    expect(await search("{subject:aurora subject:comet}")).toEqual([recent,read].sort())
    expect(await search("-{subject:aurora subject:comet}")).toEqual([old])
    expect(await search("is:unread (subject:comet OR subject:eclipse)")).toEqual([old])
    expect(await search("subject:aurora subject:comet")).toEqual([])
    expect(await search("newer_than:soon")).toEqual([])
    const plans = await inject("dinner plans",20,["INBOX"],"carol@example.test","alice@example.test")
    const movie = await inject("dinner movie night",20,["INBOX"],"dave@example.test","carol@example.test")
    expect(await search("from:(alice@example.test OR dave@example.test)")).toEqual([movie])
    expect(await search("from:(alice@example.test OR erin@example.test)")).toEqual([])
    expect(await search("from:{carol@example.test dave@example.test}")).toEqual([plans,movie].sort())
    expect(await search("subject:(dinner movie)")).toEqual([movie])
    expect(await search("subject:(movie plans)")).toEqual([])
    expect(await search("subject:dinner -subject:(dinner movie)")).toEqual([plans])
    expect(await search("from:")).toEqual([])
    const history = (start:string) => call("/gmail/v1/users/me/history?startHistoryId=" + start)
    const { historyId } = await (await call("/gmail/v1/users/me/profile")).json()
    expect((await history(historyId)).status).toBe(200)
    const expired = await history("1")
    expect(expired.status).toBe(404)
    expect(await expired.json()).toMatchObject({error:{code:404,status:"NOT_FOUND"}})
    for (let i = 0; i < 510; i += 1) await call("/gmail/v1/users/me/messages/" + recent + "/modify",{[i % 2 ? "removeLabelIds" : "addLabelIds"]:["STARRED"]})
    expect((await history(historyId)).status).toBe(404)
    const latest = (await (await call("/gmail/v1/users/me/profile")).json()).historyId
    expect((await history(String(Number(latest) - 10))).status).toBe(200)
    expect((await history(String(Number(latest) + 1))).status).toBe(404)
  } finally { await google.stop() }
},60000)

type Call = (path:string,data?:object) => Promise<Response>
type Message = Record<string,unknown> & {type:string}
type Json = (path:string,data?:object) => ReturnType<Response["json"]>
type ToolCall = {id:string,type:string,function:{name:string,arguments:string}}
type ToolDelta = {index:number,id?:string,function:{name?:string,arguments:string}}
type LinkedNode = {value:number,next:LinkedNode|null}

const weather = {type:"function",function:{name:"get_weather",strict:true,parameters:{
  type:"object",additionalProperties:false,required:["location","unit","days","hourly"],
  properties:{location:{type:"string",minLength:2},unit:{type:"string",enum:["celsius","fahrenheit"]},
    days:{type:"integer",minimum:1,maximum:7},hourly:{type:"array",items:{type:"object",additionalProperties:false,
      required:["hour"],properties:{hour:{type:"integer",minimum:0}}}}}
}}}
const reminder = {type:"function",function:{name:"create_reminder",parameters:{type:"object",properties:{at:{type:"string",format:"date-time"}},required:["at"]}}}

async function events(response:Response) {
  expect(response.status).toBe(200)
  expect(response.headers.get("content-type")).toContain("text/event-stream")
  const frames = (await response.text()).split("\n").filter(line => line.startsWith("data: ")).map(line => line.slice(6))
  expect(frames.at(-1)).toBe("[DONE]")
  return frames.slice(0,-1).map(frame => JSON.parse(frame))
}

async function inferenceJourney(id:string,route:string,call:Call,json:Json) {
  const refused = async (data:object) => {
    const response = await call(route,data)
    const body = await response.json()
    expect(response.status,JSON.stringify(body)).toBe(400)
    return id === "cerebras" ? body : body.error
  }
  const ask = (content:string,extra:object = {}) => json(route,{model:"llama-3.3-70b",messages:[{role:"user",content}],...extra})
  const required = await ask("Plan my week",{tools:[weather,reminder],tool_choice:"required"})
  expect(required.choices[0]).toMatchObject({finish_reason:"tool_calls",message:{role:"assistant",content:null,
    tool_calls:[{id:expect.stringMatching(/^call_/),type:"function",function:{name:"get_weather"}}]}})
  const call0 = required.choices[0].message.tool_calls[0]
  expect(JSON.parse(call0.function.arguments)).toEqual({location:"Plan my week",unit:"celsius",days:1,hourly:[{hour:0}]})
  const named = await ask("Plan my week",{tools:[weather,reminder],tool_choice:{type:"function",function:{name:"create_reminder"}}})
  expect(named.choices[0].message.tool_calls.map((c:ToolCall) => [c.function.name,JSON.parse(c.function.arguments)]))
    .toEqual([["create_reminder",{at:"2025-01-01T00:00:00Z"}]])
  const auto = await ask("What is the weather in Paris?",{tools:[weather,reminder]})
  expect(auto.choices[0].message.tool_calls.map((c:ToolCall) => c.function.name)).toEqual(["get_weather"])
  const chat = await ask("Hello there",{tools:[weather,reminder]})
  expect(chat.choices[0]).toMatchObject({finish_reason:"stop",message:{content:expect.stringContaining("Hello there")}})
  expect(chat.choices[0].message).not.toHaveProperty("tool_calls")
  expect((await ask("What is the weather in Paris?",{tools:[weather],tool_choice:"none"})).choices[0].finish_reason).toBe("stop")
  const turn = [{role:"user",content:"What is the weather in Paris?"},{role:"assistant",content:null,tool_calls:[call0]}]
  const answered = await json(route,{model:"llama-3.3-70b",tools:[weather],messages:[...turn,{role:"tool",tool_call_id:call0.id,content:"18C and sunny"}]})
  expect(answered.choices[0]).toMatchObject({finish_reason:"stop",message:{content:"The get_weather tool returned: 18C and sunny"}})
  expect(await refused({model:"m",tools:[weather],messages:[turn[0],{role:"tool",tool_call_id:"call_unknown",content:"x"}]}))
    .toMatchObject({message:expect.stringContaining("must be a response to a preceeding message with 'tool_calls'"),param:"messages.[1].role"})
  expect(await refused({model:"m",tools:[weather],messages:turn})).toMatchObject({message:expect.stringContaining(call0.id)})
  expect(await refused({model:"m",messages:turn.slice(0,1),tool_choice:"required"})).toMatchObject({param:"tool_choice"})
  expect(await refused({model:"m",messages:turn.slice(0,1),tools:[weather],tool_choice:{type:"function",function:{name:"absent"}}}))
    .toMatchObject({param:"tool_choice"})
  const loose = {...weather,function:{...weather.function,parameters:{type:"object",properties:{location:{type:"string"}}}}}
  expect(await refused({model:"m",messages:turn.slice(0,1),tools:[loose]}))
    .toMatchObject({message:expect.stringContaining("'additionalProperties' is required to be supplied and to be false"),param:"tools[0].function.parameters"})

  const streamed = await events(await call(route,{model:"llama-3.3-70b",stream:true,stream_options:{include_usage:true},
    messages:turn.slice(0,1),tools:[weather]}))
  const toolDeltas = streamed.flatMap(chunk => chunk.choices.flatMap((c:{delta:{tool_calls?:ToolDelta[]}}) => c.delta.tool_calls ?? []))
  expect(toolDeltas[0]).toMatchObject({index:0,id:expect.stringMatching(/^call_/),type:"function",function:{name:"get_weather",arguments:""}})
  expect(JSON.parse(toolDeltas.map((d:ToolDelta) => d.function.arguments).join(""))).toMatchObject({unit:"celsius",days:1})
  expect(streamed.at(-2).choices[0].finish_reason).toBe("tool_calls")
  expect(streamed.at(-1)).toMatchObject({choices:[],usage:{total_tokens:expect.any(Number)}})
  expect(streamed.slice(0,-1).every(chunk => chunk.usage === null)).toBe(true)
  const plain = await events(await call(route,{model:"llama-3.3-70b",stream:true,messages:[{role:"user",content:"Hi"}]}))
  expect(plain.at(-1).choices[0].finish_reason).toBe("stop")
  expect(plain.some(chunk => "usage" in chunk)).toBe(false)
  expect(plain.map(chunk => chunk.choices[0].delta.content ?? "").join("")).toContain("Hi")
  expect(await refused({model:"m",messages:turn.slice(0,1),stream_options:{include_usage:true}})).toMatchObject({param:"stream_options"})

  const contact = {type:"object",additionalProperties:false,required:["name","tier","age","tags","address","note"],properties:{
    name:{type:"string"},tier:{type:"string",enum:["gold","silver"]},age:{type:"integer",exclusiveMinimum:17},
    tags:{type:"array",items:{type:"string"},minItems:2},note:{anyOf:[{type:"null"},{type:"string",maxLength:4}]},
    address:{$ref:"#/$defs/address"}},$defs:{address:{type:"object",additionalProperties:false,required:["zip"],properties:{zip:{type:"string",format:"uuid"}}}}}
  const structured = await ask("Extract the contact",{response_format:{type:"json_schema",json_schema:{name:"contact",strict:true,schema:contact}}})
  const extracted = JSON.parse(structured.choices[0].message.content)
  expect(extracted).toMatchObject({tier:"gold",age:18,tags:[expect.any(String),expect.any(String)],address:{zip:expect.any(String)}})
  expect(extracted.note).toHaveLength(4)
  expect(Object.keys(extracted).sort()).toEqual([...contact.required].sort())
  const lax = {...contact,additionalProperties:true}
  expect(await refused({model:"m",messages:turn.slice(0,1),response_format:{type:"json_schema",json_schema:{name:"contact",strict:true,schema:lax}}}))
    .toMatchObject({message:expect.stringContaining("Invalid schema for response_format 'contact'"),param:"response_format"})
  expect(await refused({model:"m",messages:turn.slice(0,1),response_format:{type:"json_schema"}})).toMatchObject({param:"response_format.json_schema"})
  const shaped = await json(route,{model:"llama-3.3-70b",response_format:{type:"json_object"},messages:[
    {role:"system",content:'Answer only with JSON like {"answer": "...", "confidence": 0.5, "sources": ["..."]}'},{role:"user",content:"Is it raining?"}]})
  expect(Object.keys(JSON.parse(shaped.choices[0].message.content))).toEqual(["answer","confidence","sources"])
  expect(JSON.parse((await ask("Is it raining? Reply in JSON.",{response_format:{type:"json_object"}})).choices[0].message.content))
    .toEqual({text:expect.stringContaining("Is it raining?")})
  if (id === "openai") expect(await refused({model:"m",messages:[{role:"user",content:"Is it raining?"}],response_format:{type:"json_object"}}))
    .toEqual({message:"'messages' must contain the word 'json' in some form, to use 'response_format' of type 'json_object'.",type:"invalid_request_error",param:"messages",code:null})
  const linked = {type:"object",properties:{linked_list:{$ref:"#/$defs/linked_list_node"}},$defs:{linked_list_node:{type:"object",
    properties:{value:{type:"number"},next:{anyOf:[{$ref:"#/$defs/linked_list_node"},{type:"null"}]}},additionalProperties:false,required:["next","value"]}},
    additionalProperties:false,required:["linked_list"]}
  const walk = (list:{linked_list:LinkedNode}) => {
    const values:number[] = []
    for (let node:LinkedNode|null = list.linked_list; node; node = node.next) values.push(node.value)
    return values
  }
  const listed = await ask("Build a list",{response_format:{type:"json_schema",json_schema:{name:"linked_list",strict:true,schema:linked}}})
  expect(walk(JSON.parse(listed.choices[0].message.content)).length).toBeGreaterThan(0)
  const saved = await ask("Save a list",{tools:[{type:"function",function:{name:"save_list",strict:true,parameters:linked}}],tool_choice:"required"})
  expect(walk(JSON.parse(saved.choices[0].message.tool_calls[0].function.arguments)).length).toBeGreaterThan(0)
  const fields = {score:{type:"number",exclusiveMinimum:0,exclusiveMaximum:1},share:{type:"number",minimum:0,exclusiveMaximum:0.5},
    below:{type:"integer",exclusiveMaximum:-5},code:{type:"string",pattern:"^[A-Z]{3}$"},sku:{type:"string",pattern:"^SKU-\\d{4}$"},
    answer:{type:"string",pattern:"^(yes|no)$"},email:{type:"string",format:"email",maxLength:5},short:{type:"string",maxLength:4}}
  const bounded = {type:"object",additionalProperties:false,required:Object.keys(fields),properties:fields}
  const sampled = JSON.parse((await ask("Score it",{response_format:{type:"json_schema",json_schema:{name:"bounded",strict:true,schema:bounded}}})).choices[0].message.content)
  expect(sampled.score > 0 && sampled.score < 1 && sampled.share >= 0 && sampled.share < 0.5 && sampled.below < -5).toBe(true)
  expect(sampled).toMatchObject({code:expect.stringMatching(/^[A-Z]{3}$/),sku:expect.stringMatching(/^SKU-\d{4}$/),answer:expect.stringMatching(/^(yes|no)$/),
    email:expect.stringMatching(/^[^@\s]+@[^@\s]+\.[a-z]+$/),short:expect.stringMatching(/^.{1,4}$/)})

  if (id === "openai") {
    const embed = async (data:object) => (await json("/v1/embeddings",{input:["alpha","beta"],...data})).data.map((d:{embedding:number[]}) => d.embedding)
    const norm = (v:number[]) => Math.hypot(...v)
    const [small,other] = await embed({model:"text-embedding-3-small"})
    expect(small).toHaveLength(1536)
    expect(norm(small)).toBeCloseTo(1,6)
    expect(other).not.toEqual(small)
    expect((await embed({model:"text-embedding-3-small"}))[0]).toEqual(small)
    expect((await embed({model:"text-embedding-3-large"}))[0]).toHaveLength(3072)
    expect((await embed({model:"text-embedding-ada-002"}))[0]).toHaveLength(1536)
    const [short] = await embed({model:"text-embedding-3-small",dimensions:256})
    expect(short).toHaveLength(256)
    expect(norm(short)).toBeCloseTo(1,6)
    expect(Math.sign(short[0])).toBe(Math.sign(small[0]))
    const [encoded] = await embed({model:"text-embedding-3-small",encoding_format:"base64"})
    expect(Array.from(new Float32Array(new Uint8Array(Buffer.from(encoded,"base64")).buffer))[0]).toBeCloseTo(small[0],6)
    for (const [model,dimensions,code] of [["text-embedding-3-small",0,"integer_below_min_value"],["text-embedding-3-small",2000,"integer_above_max_value"],
      ["text-embedding-3-small",1.5,"invalid_type"],["text-embedding-ada-002",256,null]] as const) {
      const response = await call("/v1/embeddings",{model,input:"alpha",dimensions})
      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({error:{message:expect.any(String),type:"invalid_request_error",param:code ? "dimensions" : null,code}})
    }
  } else if (id === "cerebras") {
    const thought = await json(route,{model:"gpt-oss-120b",messages:[{role:"user",content:"Hi"}]})
    expect(thought.choices[0].message).toMatchObject({content:expect.any(String),reasoning:expect.stringContaining("Hi")})
    expect(thought.usage.completion_tokens_details.reasoning_tokens).toBe(thought.choices[0].message.reasoning.length)
    expect((await ask("Hi")).choices[0].message).not.toHaveProperty("reasoning")
    expect((await json(route,{model:"gpt-oss-120b",reasoning_format:"hidden",messages:[{role:"user",content:"Hi"}]})).choices[0].message)
      .not.toHaveProperty("reasoning")
    const reasoned = await events(await call(route,{model:"gpt-oss-120b",stream:true,messages:[{role:"user",content:"Hi"}]}))
    expect(reasoned.map(chunk => chunk.choices[0]?.delta.reasoning ?? "").join("")).toBe(thought.choices[0].message.reasoning)
  } else {
    const result = async (model:string) => (await json("/client/v4/accounts/demo/ai/run/"+model,{text:["alpha"]})).result
    expect(await result("@cf/baai/bge-base-en-v1.5")).toMatchObject({shape:[1,768]})
    const small = await result("@cf/baai/bge-small-en-v1.5")
    expect(small.shape).toEqual([1,384])
    expect(Math.hypot(...small.data[0])).toBeCloseTo(1,6)
    expect(await result("@cf/baai/bge-large-en-v1.5")).toMatchObject({shape:[1,1024]})
    expect((await result("@cf/pfnet/plamo-embedding-1b")).shape).toEqual([1,2048])
    const run = "/client/v4/accounts/demo/ai/run/@cf/"
    const malformed = await call(run+"baai/bge-base-en-v1.5",{text:[1]})
    expect([malformed.status,await malformed.json()]).toEqual([400,expect.objectContaining({success:false,errors:[expect.objectContaining({code:5006})]})])
    const questions = {reply:{type:"noul",instructions:"Reply?"},lane:{type:"choice",criteria:{billing:"Billing question",outage:"Service outage"}},
      severity:{type:"score",criteria:["minor","major","critical"]}}
    const decide = {model:"clef-flash",state:{text:"Our service outage is critical"},questions}
    const clef = await json(run+"cloudflare/clef-flash",decide)
    expect(clef).toMatchObject({success:true,errors:[],result:{model:"clef-flash",answers:{reply:{type:"noul",noul:expect.any(Number)},
      lane:{type:"choice",choice:"outage",confidence:clef.result.answers.lane.probabilities.outage},
      severity:{type:"score",score:2,legend:{"0":"minor","1":"major","2":"critical"}}},usage:{input_tokens:expect.any(Number)}}})
    expect(Object.keys(clef.result.answers)).toEqual(Object.keys(questions))
    expect(await json(run+"cloudflare/clef-flash",decide)).toEqual(clef)
    const vague = await call(run+"cloudflare/clef-flash",{model:"clef-flash",state:{text:"hi"}})
    expect([vague.status,(await vague.json()).success]).toEqual([400,false])
  }
}

async function rideJourney(call:Call,json:Json) {
  const advance = async (data:object) => {
    const response = await call("/__control/advance",data)
    return [response.status,await response.json()]
  }
  expect((await json("/v1/trips/ride-seed-1")).status).toBe("accepted")
  const trip = await json("/v1/trips",{pickupTimeMin:10})
  expect(trip.status).toBe("processing")
  const tripRef = trip.tripRef
  expect(await advance({tripRef})).toEqual([200,expect.objectContaining({status:"accepted",etaMin:6})])
  expect(await advance({tripRef,status:"no_drivers_available"})).toEqual([409,expect.objectContaining({error:"invalid_status_transition"})])
  expect(await advance({tripRef,status:"en_route"})).toEqual([400,expect.objectContaining({error:"invalid_status"})])
  for (const status of ["arriving","in_progress"]) expect(await advance({tripRef,status})).toEqual([200,expect.objectContaining({status,etaMin:0})])
  const late = await call("/v1/trips/"+tripRef+"/cancel",{})
  expect([late.status,await late.json()]).toEqual([409,expect.objectContaining({error:"trip_not_cancellable",status:"in_progress"})])
  expect(await advance({tripRef})).toEqual([200,expect.objectContaining({status:"completed"})])
  expect(await advance({tripRef})).toEqual([409,expect.objectContaining({error:"trip_already_terminal"})])
  expect(await json("/v1/trips/ride-seed-1/cancel",{})).toMatchObject({cancelled:true,status:"rider_canceled"})
  const stranded = await json("/v1/trips",{pickupTimeMin:5})
  expect(await advance({tripRef:stranded.tripRef,status:"no_drivers_available"})).toEqual([200,expect.objectContaining({status:"no_drivers_available"})])
  const dropped = await json("/v1/trips",{pickupTimeMin:5})
  expect(await advance({tripRef:dropped.tripRef,status:"driver_canceled"})).toEqual([409,expect.objectContaining({status:"processing"})])
  await advance({tripRef:dropped.tripRef})
  expect(await advance({tripRef:dropped.tripRef,status:"driver_canceled"})).toEqual([200,expect.objectContaining({status:"driver_canceled",etaMin:0})])
}

async function anthropicJourney(origin:string,call:Call,json:Json) {
  const send = (data:object,headers:Record<string,string>) => fetch(origin+"/v1/messages",{method:"POST",redirect:"error",
    headers:{"content-type":"application/json","x-vibestack-namespace":"desk",...headers},body:JSON.stringify(data)})
  const error = async (response:Response,status:number,type:string) => {
    const body = await response.json()
    expect(response.status,JSON.stringify(body)).toBe(status)
    expect(body).toEqual({type:"error",error:{type,message:expect.any(String)},request_id:expect.stringMatching(/^req_/)})
    expect(response.headers.get("request-id")).toBe(body.request_id)
    return body.error.message
  }
  const version = {"anthropic-version":"2023-06-01"}
  const hello = {model:"claude-opus-5-5",max_tokens:1024,messages:[{role:"user",content:"Hello there"}]}
  expect(await error(await send(hello,version),401,"authentication_error")).toBe("x-api-key header is required")
  expect(await error(await send(hello,{...version,"x-api-key":"sk-ant-api03-"+"x".repeat(40)}),401,"authentication_error")).toBe("invalid x-api-key")
  expect(await error(await send(hello,{"x-api-key":"sim-anthropic-api-key"}),400,"invalid_request_error")).toBe("anthropic-version: header is required")
  expect((await (await send(hello,{...version,authorization:"Bearer sim-anthropic-auth-token"})).json()).type).toBe("message")
  const reply = await json("/v1/messages",hello)
  expect(reply).toEqual({id:expect.stringMatching(/^msg_/),type:"message",role:"assistant",model:"claude-opus-5-5",
    content:[{type:"text",text:"Emulated reply: Hello there"}],stop_reason:"end_turn",stop_sequence:null,stop_details:null,
    usage:{input_tokens:3,output_tokens:7,cache_creation_input_tokens:0,cache_read_input_tokens:0,service_tier:"standard"}})
  expect(await json("/v1/messages/count_tokens",{model:"claude-opus-5-5",messages:hello.messages})).toEqual({input_tokens:3})
  expect(await json("/v1/messages",{...hello,max_tokens:2})).toMatchObject({stop_reason:"max_tokens",content:[{text:"Emulated"}],usage:{output_tokens:2}})
  expect(await json("/v1/messages",{...hello,stop_sequences:["there"]})).toMatchObject({stop_reason:"stop_sequence",stop_sequence:"there",content:[{text:"Emulated reply: Hello "}]})
  const answer = {type:"object",additionalProperties:false,required:["answer","score"],properties:{answer:{type:"string"},score:{type:"integer",minimum:3}}}
  const structured = await json("/v1/messages",{...hello,output_config:{format:{type:"json_schema",schema:answer}}})
  expect(JSON.parse(structured.content[0].text)).toEqual({answer:"Emulated reply: Hello there",score:3})
  const invalid = async (data:object) => error(await call("/v1/messages",data),400,"invalid_request_error")
  expect(await invalid({model:hello.model,messages:hello.messages})).toBe("max_tokens: Field required")
  expect(await invalid({...hello,messages:[]})).toContain("messages")
  expect(await error(await call("/v1/messages",{...hello,model:"gpt-4o"}),404,"not_found_error")).toBe("model: gpt-4o")

  const models = await json("/v1/models?limit=2")
  expect(models).toEqual({data:[expect.objectContaining({type:"model",id:"claude-fable-5-2"}),expect.objectContaining({id:"claude-opus-5-5"})],
    has_more:true,first_id:"claude-fable-5-2",last_id:"claude-opus-5-5"})
  expect((await json("/v1/models?after_id=claude-opus-5-5&limit=1")).data.map((m:{id:string}) => m.id)).toEqual(["claude-sonnet-5-5"])
  expect(await json("/v1/models/claude-opus-5-5")).toMatchObject({type:"model",display_name:"Claude Opus 5.5",created_at:expect.any(String),max_input_tokens:1000000})
  expect(await error(await call("/v1/models/claude-unknown"),404,"not_found_error")).toBe("model: claude-unknown")
  expect(await error(await call("/v1/models?limit=0"),400,"invalid_request_error")).toContain("limit")

  const weather = {name:"get_weather",description:"Current weather",input_schema:{type:"object",required:["location","unit"],
    properties:{location:{type:"string"},unit:{type:"string",enum:["celsius","fahrenheit"]}}}}
  const reminder = {name:"create_reminder",input_schema:{type:"object",properties:{at:{type:"string",format:"date-time"}},required:["at"]}}
  const ask = (content:string,extra:object = {}) => json("/v1/messages",{...hello,messages:[{role:"user",content}],tools:[weather,reminder],...extra})
  const auto = await ask("What is the weather in Paris?")
  expect(auto).toMatchObject({stop_reason:"tool_use",content:[{type:"text",text:"I'll use the get_weather tool."},
    {type:"tool_use",id:expect.stringMatching(/^toolu_/),name:"get_weather",input:{location:"What is the weather in Paris?",unit:"celsius"}}]})
  expect((await ask("Plan my week",{tool_choice:{type:"tool",name:"create_reminder"}})).content)
    .toEqual([{type:"tool_use",id:expect.stringMatching(/^toolu_/),name:"create_reminder",input:{at:"2025-01-01T00:00:00Z"}}])
  expect((await ask("Plan my week",{tool_choice:{type:"any"}})).content.map((b:{name:string}) => b.name)).toEqual(["get_weather"])
  expect((await ask("Hello there")).stop_reason).toBe("end_turn")
  expect((await ask("What is the weather in Paris?",{tool_choice:{type:"none"}})).stop_reason).toBe("end_turn")
  const use = auto.content[1]
  const turn = [{role:"user",content:"What is the weather in Paris?"},{role:"assistant",content:auto.content}]
  const answered = await json("/v1/messages",{...hello,tools:[weather],messages:[...turn,{role:"user",content:[{type:"tool_result",tool_use_id:use.id,content:"18C and sunny"}]}]})
  expect(answered).toMatchObject({stop_reason:"end_turn",content:[{type:"text",text:"The get_weather tool returned: 18C and sunny"}]})
  expect(await invalid({...hello,tools:[weather],messages:[...turn,{role:"user",content:"Thanks"}]})).toContain(use.id)
  expect(await invalid({...hello,messages:[{role:"user",content:[{type:"tool_result",tool_use_id:"toolu_unknown",content:"x"}]}]}))
    .toContain("unexpected `tool_use_id` found in `tool_result` blocks: toolu_unknown")
  expect(await invalid({...hello,tool_choice:{type:"any"}})).toContain("tool_choice")
  expect(await invalid({...hello,tools:[weather],tool_choice:{type:"tool",name:"absent"}})).toContain("absent")

  const frames = async (response:Response) => {
    expect([response.status,response.headers.get("content-type")]).toEqual([200,expect.stringContaining("text/event-stream")])
    return (await response.text()).trim().split("\n\n").map(chunk => {
      const [event,data] = chunk.split("\n")
      const parsed = JSON.parse(data.slice(6))
      expect(event).toBe("event: "+parsed.type)
      return parsed
    })
  }
  const streamed = await frames(await call("/v1/messages",{...hello,stream:true}))
  expect(streamed[0]).toMatchObject({type:"message_start",message:{id:expect.stringMatching(/^msg_/),content:[],stop_reason:null}})
  expect(streamed[2]).toEqual({type:"content_block_start",index:0,content_block:{type:"text",text:""}})
  expect(streamed.filter(f => f.type === "content_block_delta").map(f => f.delta.text).join("")).toBe(reply.content[0].text)
  expect(streamed.slice(-2)).toEqual([{type:"message_delta",delta:{stop_reason:"end_turn",stop_sequence:null},usage:{output_tokens:7}},{type:"message_stop"}])
  const tooled = await frames(await call("/v1/messages",{...hello,stream:true,tools:[weather],tool_choice:{type:"any"}}))
  expect(tooled.find(f => f.type === "content_block_start").content_block).toMatchObject({type:"tool_use",name:"get_weather",input:{}})
  expect(JSON.parse(tooled.filter(f => f.delta?.type === "input_json_delta").map(f => f.delta.partial_json).join(""))).toEqual({location:"Hello there",unit:"celsius"})
  expect(tooled.at(-2).delta.stop_reason).toBe("tool_use")

  expect(await json("/__control/script",{replies:["Scripted answer"]})).toMatchObject({queued:1})
  expect((await ask("Plan my week",{tool_choice:{type:"any"}})).content.map((b:{type:string}) => b.type)).toEqual(["tool_use"])
  expect((await json("/v1/messages",hello)).content).toEqual([{type:"text",text:"Scripted answer"}])
  expect((await json("/v1/messages",hello)).content).toEqual(reply.content)
}

type Launch = {service:string,origin:string,environment:Record<string,string>}

async function withCommand(service:string,exercise:(launch:Launch)=>Promise<void>) {
  const child = spawn(process.execPath,["emulators/providers.ts",service,"--json"],{
    cwd:new URL("../",import.meta.url),
    env:{SystemRoot:process.env.SystemRoot,PORT:"0",DISCOVERY_BASE_URL:"https://outside.invalid",
      GOOGLE_PLACES_API_URL:"https://outside.invalid",GOOGLE_PLACES_API_KEY:"never-emit"},
    stdio:["ignore","pipe","inherit"],timeout:45000
  })
  const closed = once(child,"close")
  const lines = createInterface({input:child.stdout})
  try {
    const [line] = await once(lines,"line",{signal:AbortSignal.timeout(30000)})
    const launch:Launch = JSON.parse(line)
    expect(launch.service).toBe(service)
    expect(launch.origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
    await exercise(launch)
  } finally {
    lines.close()
    child.kill()
    await closed
  }
}

test("the Google Places command gives both client variable names the same resettable server", () =>
  withCommand("google-places",async launch => {
    const {origin,environment} = launch
    expect(launch).toEqual({service:"google-places",origin,environment:{
      GOOGLE_PLACES_BASE_URL:origin,GOOGLE_PLACES_API_URL:origin
    }})
    const headers = {"x-vibestack-namespace":"places-demo","content-type":"application/json"}
    const search = (mask: string) => fetch(environment.GOOGLE_PLACES_API_URL+"/v1/places:searchText",{
      method:"POST",body:JSON.stringify({textQuery:"plumber"}),redirect:"error",
      headers:{...headers,"x-goog-api-key":"demo-only","x-goog-fieldmask":mask}
    })
    const missing = await search("")
    expect(missing.status).toBe(400)
    await missing.body?.cancel()
    const found = await search("places.id")
    expect(found.status).toBe(200)
    expect(await found.json()).toEqual({places:expect.arrayContaining([{id:"place-riverview-plumbing"}])})
    const state = async () => (await fetch(environment.GOOGLE_PLACES_BASE_URL+"/__control/state",{headers,redirect:"error"})).json()
    expect(await state()).toMatchObject({namespace:"places-demo",state:{searches:["plumber"]}})
    const id = "place-riverview-plumbing"
    const detail = (mask:string,extra:Record<string,string> = {},place = id) =>
      fetch(environment.GOOGLE_PLACES_API_URL+"/v1/places/"+place,{
        headers:{...headers,"x-goog-api-key":"demo-only","x-goog-fieldmask":mask,...extra},redirect:"error"
      })
    const full = await detail("id,displayName,formattedAddress,nationalPhoneNumber,websiteUri,rating")
    expect(full.status).toBe(200)
    expect(await full.json()).toEqual({
      id,displayName:{text:"Riverview Plumbing & Drain"},rating:4.9,
      formattedAddress:"120 Riverview Ave, Oakridge, OH 45202",nationalPhoneNumber:"(513) 555-0141"
    })
    for (const marker of ["gplaces-test-key","places-loopback-key","places-key","k_places"]) {
      const selected = await detail("id",{"x-goog-api-key":marker})
      expect(await selected.json()).toEqual({id})
    }
    const missingPlace = await detail("id",{},"unlisted")
    expect(missingPlace.status).toBe(404)
    expect(await missingPlace.json()).toMatchObject({error:{status:"NOT_FOUND"}})
    const malformed = await detail("id",{},"not.a.place")
    expect(malformed.status).toBe(400)
    expect(await malformed.json()).toMatchObject({error:{code:400,status:"INVALID_ARGUMENT"}})
    const hours = await (await detail("businessStatus,websiteUri,currentOpeningHours,regularOpeningHours.weekdayDescriptions,location",{},"place-maple-handyman")).json()
    expect(hours).toMatchObject({businessStatus:"OPERATIONAL",websiteUri:"https://maple-street-repair.example/",
      location:{latitude:39.1124,longitude:-84.5098},currentOpeningHours:{openNow:expect.any(Boolean)},
      regularOpeningHours:{weekdayDescriptions:expect.arrayContaining(["Saturday: 9:00 AM – 3:00 PM","Sunday: Closed"])}})
    expect(hours.currentOpeningHours.periods).toHaveLength(6)
    expect(hours.currentOpeningHours.periods[0]).toMatchObject({open:{hour:8,minute:0,date:{year:expect.any(Number)}},close:{hour:18}})
    const keyed = await fetch(environment.GOOGLE_PLACES_API_URL+"/v1/places/"+id+"?key=sim-google-places-api-key",{headers:{...headers,"x-goog-fieldmask":"id"},redirect:"error"})
    expect(await keyed.json()).toEqual({id})
    const liveKey = await fetch(environment.GOOGLE_PLACES_API_URL+"/v1/places/"+id+"?key=test-denied",{headers:{...headers,"x-goog-fieldmask":"id"},redirect:"error"})
    expect(liveKey.status).toBe(403)
    expect(await liveKey.text()).not.toContain("test-denied")
    const nearby = (body:object,mask = "places.id,places.primaryType") => fetch(origin+"/v1/places:searchNearby",{method:"POST",
      headers:{...headers,"x-goog-api-key":"demo-only","x-goog-fieldmask":mask},body:JSON.stringify(body),redirect:"error"})
    const center = {latitude:39.1031,longitude:-84.5120}
    const close = await nearby({locationRestriction:{circle:{center,radius:1500}},includedTypes:["plumber"],rankPreference:"DISTANCE"})
    expect(close.status).toBe(200)
    expect(await close.json()).toEqual({places:[{id,primaryType:"plumber"},{id:"place-buckeye-pipes",primaryType:"plumber"}]})
    const capped = await (await nearby({locationRestriction:{circle:{center,radius:5000}},maxResultCount:2},"places.userRatingCount")).json()
    expect(capped).toEqual({places:[{userRatingCount:311},{userRatingCount:284}]})
    expect(await (await nearby({locationRestriction:{circle:{center:{latitude:0,longitude:0},radius:100}}})).json()).toEqual({})
    for (const body of [{},{locationRestriction:{circle:{center,radius:0}}},{locationRestriction:{circle:{center,radius:100}},maxResultCount:21}]) {
      const refused = await nearby(body)
      expect(refused.status).toBe(400)
      expect(await refused.json()).toMatchObject({error:{status:"INVALID_ARGUMENT"}})
    }
    const empty = await detail("")
    expect(empty.status).toBe(400)
    await empty.body?.cancel()
    const blocked:Record<string,string>[] = [
      {"x-goog-api-key":"test-denied"}, {cookie:"test-denied"}, {authorization:"Bearer test-denied"},
      {origin:"https://outside.invalid"}, {"x-api-key":"test-denied"}
    ]
    for (const input of blocked) {
      const denied = await detail("*",input)
      expect(denied.status).toBe(403)
      expect(await denied.text()).not.toContain("test-denied")
    }
    const rejected = await fetch(origin+"/v1/places:searchText",{method:"POST",
      headers:{...headers,"x-goog-api-key":"test-denied","x-goog-fieldmask":"places.id"},
      body:JSON.stringify({textQuery:"denied"}),redirect:"error"})
    expect(rejected.status).toBe(403)
    await rejected.body?.cancel()
    expect(await state()).toMatchObject({namespace:"places-demo",state:{searches:["plumber"]}})
    const history = await fetch(origin+"/__control/requests",{headers,redirect:"error"})
    const log = await history.text()
    expect(log).toContain("/v1/places/"+id)
    expect(log).not.toMatch(/test-denied|demo-only|x-goog-api-key|textQuery|gplaces-test-key|places-loopback-key/)
    const reset = await fetch(environment.GOOGLE_PLACES_API_URL+"/__control/reset",{method:"POST",headers,body:"{}",redirect:"error"})
    expect(reset.status).toBe(200)
    await reset.body?.cancel()
    expect(await state()).toMatchObject({namespace:"places-demo",state:{searches:[]}})
  }),60000)

test("the discovery command exposes the exact prefixed URLs and serves scoped job results", () =>
  withCommand("discovery",async ({origin,environment}) => {
    expect(environment).toEqual({
      GOOGLE_PLACES_BASE_URL:origin+"/google/places/v1", YELP_API_BASE_URL:origin+"/venues/yelp/v3",
      YELP_MCP_URL:origin+"/mcp/yelp",
      DISCOVERY_BASE_URL:origin, ATS_GREENHOUSE_BASE_URL:origin+"/ats/greenhouse",
      ATS_LEVER_BASE_URL:origin+"/ats/lever", ATS_ASHBY_BASE_URL:origin+"/ats/ashby",
      INDEED_MCP_URL:origin+"/mcp/jobs", ADZUNA_API_BASE_URL:origin+"/jobs/adzuna",
      YC_API_BASE_URL:origin+"/jobs/yc", UPWORK_API_BASE_URL:origin+"/exchange/upwork",
      TASKRABBIT_API_BASE_URL:origin+"/exchange/taskrabbit/v1", HN_ALGOLIA_BASE_URL:origin+"/discovery/hn",
      PUBLIC_EVENTS_FEED_URL:origin+"/public-events/nyc-parks.json", MUNICIPAL_OPENDATA_BASE_URL:origin+"/municipal",
      LUMA_API_BASE_URL:origin+"/events/luma", EVENTBRITE_API_BASE_URL:origin+"/events/eventbrite",
      MEETUP_GRAPHQL_URL:origin+"/events/meetup/gql-ext", OBSERVATORY_TILE_URL:origin+"/tiles/{z}/{x}/{y}.png"
    })
    const headers = {"x-vibestack-namespace":"ats","content-type":"application/json"}
    const list = await fetch(environment.ATS_GREENHOUSE_BASE_URL+"/v1/boards/willow/jobs",{headers,redirect:"error"})
    expect(list.status).toBe(200)
    const result = await list.json() as {jobs:{id:number,title:string}[]}
    expect(result.jobs.length).toBeGreaterThan(0)
    const rpc = await fetch(environment.INDEED_MCP_URL,{
      method:"POST",headers,redirect:"error",body:JSON.stringify({id:42,method:"tools/call",jsonrpc:"2.0",
        params:{name:"get_job",arguments:{jobId:"job-"+result.jobs[0].id}}})
    })
    expect(await rpc.json()).toMatchObject({id:42,result:{job:{title:result.jobs[0].title}}})
    const denied = await fetch(environment.TASKRABBIT_API_BASE_URL+"/tasks",{method:"POST",headers,body:"{}",redirect:"error"})
    expect(denied.status).toBe(405)
    await denied.body?.cancel()
    const state = async (run:string) => (await fetch(environment.DISCOVERY_BASE_URL+"/__control/state?run="+run,{redirect:"error"})).json()
    expect(await state("ats")).toEqual({ok:true,namespace:"ats",state:{requests:3}})
    expect(await state("other")).toEqual({ok:true,namespace:"other",state:{requests:0}})
    const venue = await fetch(environment.GOOGLE_PLACES_BASE_URL+"/places/gp_nyc_bleecker_roasters",{
      headers:{...headers,"x-goog-api-key":"sim-google-places-api-key","x-goog-fieldmask":"id,displayName.text"},redirect:"error"
    })
    expect(await venue.json()).toEqual({id:"gp_nyc_bleecker_roasters",displayName:{text:"Demo Bleecker Roasters"}})
    const fusion = await fetch(environment.YELP_API_BASE_URL+"/businesses/yelp_nyc_bleecker_roasters",{
      headers:{...headers,authorization:"Bearer sim-yelp-api-key"},redirect:"error"
    })
    expect(await fusion.json()).toMatchObject({name:"Demo Bleecker Roasters"})
    const tie = await fetch(environment.YELP_MCP_URL,{method:"POST",headers:{...headers,authorization:"Bearer sim-yelp-mcp-key"},redirect:"error",
      body:JSON.stringify({jsonrpc:"2.0",id:7,method:"tools/call",params:{
        name:"yelp_agent",arguments:{venueId:"gp_nyc_bleecker_roasters"}}})})
    expect(await tie.json()).toMatchObject({id:7,result:{structuredContent:{business:{
      url:environment.YELP_API_BASE_URL+"/businesses/yelp_nyc_bleecker_roasters"
    }}}})
  }),60000)

test("the Slack launch exposes team, history and reply endpoints", () =>
  withCommand("slack",async ({origin,environment}) => {
    expect(environment).toEqual({SLACK_BASE_URL:origin,SLACK_API_URL:origin+"/api/"})
    const headers = {authorization:"Bearer demo-only","x-vibestack-namespace":"workspace"}
    const history = await fetch(environment.SLACK_API_URL+"conversations.history?channel=C01GENERAL",{headers,redirect:"error"})
    const result = await history.json() as {messages:{ts:string}[]}
    expect(result).toMatchObject({ok:true,messages:[{user:"U02MAYA",reply_count:2}]})
    const send = (text:string,auth=headers.authorization) => fetch(environment.SLACK_API_URL+"chat.postMessage",{
      method:"POST",headers:{...headers,authorization:auth},redirect:"error",
      body:new URLSearchParams({channel:"C01GENERAL",text,thread_ts:result.messages[0].ts})
    })
    const refused = await send("refused","Bearer denied")
    expect([refused.status,await refused.json()]).toEqual([200,{ok:false,error:"invalid_auth"}])
    expect(await (await send("Local reply")).json()).toMatchObject({ok:true,message:{user:"U01OWNER"}})
    const read = async () => {
      const query = new URLSearchParams({channel:"C01GENERAL",ts:result.messages[0].ts})
      return (await fetch(environment.SLACK_BASE_URL+"/api/conversations.replies?"+query,{headers,redirect:"error"})).json()
    }
    expect(await read()).toMatchObject({messages:[{reply_count:3},{},{},{text:"Local reply"}]})
    const reset = await fetch(origin+"/__control/reset",{method:"POST",headers:{"x-vibestack-namespace":"workspace"},redirect:"error"})
    expect(reset.status).toBe(200)
    await reset.body?.cancel()
    expect(await read()).toMatchObject({messages:[{reply_count:2},{},{}]})
  }),60000)

test("the Cloudflare AI launch advertises the REST base that Cloudflare clients read", () =>
  withCommand("cloudflare-ai",async ({origin,environment}) => {
    expect(environment).toEqual({CLOUDFLARE_AI_BASE_URL:origin,CLOUDFLARE_API_BASE_URL:origin+"/client/v4"})
    const run = await fetch(environment.CLOUDFLARE_API_BASE_URL+"/accounts/acct-1/ai/run/@cf/baai/bge-large-en-v1.5",{
      method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({text:"alpha"}),redirect:"error"})
    expect(await run.json()).toMatchObject({success:true,result:{shape:[1,1024],data:[expect.any(Array)]}})
  }),60000)

test("the Anthropic launch serves the Messages API at ANTHROPIC_BASE_URL", () =>
  withCommand("anthropic",async ({origin,environment}) => {
    expect(environment).toEqual({ANTHROPIC_BASE_URL:origin})
    const models = await fetch(environment.ANTHROPIC_BASE_URL+"/v1/models",{redirect:"error",
      headers:{"x-api-key":"sim-anthropic-api-key","anthropic-version":"2023-06-01"}})
    expect(await models.json()).toMatchObject({data:expect.arrayContaining([expect.objectContaining({id:"claude-opus-5-5"})])})
    const refused = await fetch(environment.ANTHROPIC_BASE_URL+"/v1/models",{redirect:"error",headers:{"anthropic-version":"2023-06-01"}})
    expect(refused.status).toBe(401)
    await refused.body?.cancel()
  }),60000)

test("the decision launch maps the gateway and API-root clients to the same local endpoints", () =>
  withCommand("jev",async ({origin,environment}) => {
    expect(environment).toEqual({
      TYPESAFE_BASE_URL:origin,TYPESAFE_API_BASE_URL:origin,
      CLOUDFLARE_AI_GATEWAY_URL:origin+"/client/v4/accounts/acct-1/ai/run",
      CLOUDFLARE_AI_BASE_URL:origin+"/client/v4"
    })
    const options = (model:string,marker:string) => ({
      method:"POST",headers:{authorization:"Bearer "+marker,"content-type":"application/json"},
      body:JSON.stringify({model,state:{prompt:"Check screen"},questions:{urgent:{type:"noul",instructions:"Urgent?"}}}),
      redirect:"error" as const
    })
    const expected = {answers:{urgent:{type:"noul",noul:0.91}}}
    const path = environment.TYPESAFE_BASE_URL+"/v1/systemone"
    expect((await fetch(path,options("jev-latest","wrong"))).status).toBe(401)
    expect(await (await fetch(path,options("jev-latest","jev-key"))).json()).toMatchObject(expected)
    const gateway = environment.CLOUDFLARE_AI_GATEWAY_URL+"/@cf/cloudflare/clef-2"
    expect(gateway).toBe(environment.CLOUDFLARE_AI_BASE_URL+"/accounts/acct-1/ai/run/@cf/cloudflare/clef-2")
    expect(await (await fetch(gateway,options("clef-2","cf-tok"))).json()).toMatchObject({success:true,result:expected})
  }),60000)

async function voiceJourney(origin:string,call:Call) {
  const speech = {model_id:"sonic-3.6",voice:{id:"voice-1"},transcript:"Synthetic voice sample"}
  const tts = async (output_format:object, path = "/tts/bytes", extra:object = {}) => call(path,{...speech,output_format,...extra})
  const audio = async (output_format:object) => {
    const response = await tts(output_format)
    expect(response.status).toBe(200)
    return {type:response.headers.get("content-type"),bytes:Buffer.from(await response.arrayBuffer())}
  }
  const refused = async (response:Response, status:number) => {
    const body = await response.json()
    expect(response.status,JSON.stringify(body)).toBe(status)
    expect(body).toMatchObject({error_code:expect.toBeOneOf([null,expect.any(String)]),title:expect.any(String),
      message:expect.any(String),request_id:expect.any(String)})
    return body
  }
  const plain = await fetch(origin + "/voices",{headers:{authorization:"Bearer demo-only","x-vibestack-namespace":"desk"}})
  expect(plain.status).toBe(400)
  expect(await plain.text()).toMatch(/^Invalid API version: /)
  const realKey = "sk_car_" + "A1b2C3d4E5f6G7h8"
  const secret = await fetch(origin + "/voices",{headers:{authorization:"Bearer " + realKey,"cartesia-version":"2026-08-14"}})
  expect(JSON.stringify(await refused(secret,401))).not.toContain(realKey)
  expect((await fetch(origin + "/voices",{headers:{"cartesia-version":"2026-08-14"}})).status).toBe(401)
  expect((await fetch(origin + "/voices",{headers:{"x-api-key":"sim-cartesia-api-key","cartesia-version":"2026-08-14"}})).status).toBe(200)

  const wav = await audio({container:"wav",encoding:"pcm_mulaw",sample_rate:8000})
  expect(wav.type).toBe("audio/wav")
  expect([wav.bytes.toString("ascii",8,12),wav.bytes.readUInt16LE(20),wav.bytes.readUInt32LE(24)]).toEqual(["WAVE",7,8000])
  const s16 = await audio({container:"raw",encoding:"pcm_s16le",sample_rate:24000})
  expect(s16.type).toBe("application/octet-stream")
  expect(s16.bytes.byteLength).toBe(1.3 * 24000 * 2)
  expect(s16.bytes.subarray(0,4).toString("ascii")).not.toBe("RIFF")
  expect((await audio({container:"raw",encoding:"pcm_f32le",sample_rate:24000})).bytes.byteLength).toBe(1.3 * 24000 * 4)
  expect((await audio({container:"raw",encoding:"pcm_alaw",sample_rate:16000})).bytes.byteLength).toBe(1.3 * 16000)
  const mp3 = await audio({container:"mp3",sample_rate:44100,bit_rate:128000})
  expect(mp3.type).toBe("audio/mpeg")
  expect([...mp3.bytes.subarray(0,4)]).toEqual([0xff,0xfb,0x90,0xc0])
  expect(mp3.bytes.byteLength).toBe(50 * 417)
  expect([...(await audio({container:"mp3",sample_rate:8000,bit_rate:32000})).bytes.subarray(0,3)]).toEqual([0xff,0xe3,0x48])
  await refused(await tts({container:"raw",sample_rate:24000}),400)
  await refused(await tts({container:"mp3",sample_rate:44100,bit_rate:100000}),400)
  await refused(await tts({container:"wav"},"/tts/bytes",{voice:undefined}),400)
  expect((await refused(await tts({container:"wav"},"/tts/bytes",{model_id:"other"}),400)).error_code).toBe("model_not_found")

  const sse = await tts({container:"raw",encoding:"pcm_s16le",sample_rate:16000},"/tts/sse",
    {add_timestamps:true,add_phoneme_timestamps:true,context_id:"sse-1"})
  expect(sse.headers.get("content-type")).toContain("text/event-stream")
  const frames = (await sse.text()).split("\n").filter(Boolean)
  expect(frames.every(line => line.startsWith("data: "))).toBe(true)
  const events:Message[] = frames.map(line => JSON.parse(line.slice(6)))
  expect(events.map(event => event.type)).toEqual(["chunk","chunk","chunk","timestamps","phoneme_timestamps","done"])
  expect(events[0]).toMatchObject({done:false,status_code:206,context_id:"sse-1",step_time:expect.any(Number)})
  expect(Buffer.from(String(events[0].data),"base64").byteLength).toBe(0.55 * 16000 * 2)
  expect(events[3]).toMatchObject({word_timestamps:{words:["Synthetic","voice","sample"],start:[0,0.55,0.9],end:[0.55,0.9,1.3]}})
  expect(events[4]).toMatchObject({phoneme_timestamps:{phonemes:expect.arrayContaining(["s","y"]),start:expect.any(Array)}})
  expect(events[5]).toMatchObject({type:"done",done:true,status_code:206,context_id:"sse-1"})
  await refused(await tts({container:"wav"},"/tts/sse"),400)

  const tagged = await audio({container:"wav",sample_rate:16000})
  const transcribe = (parts:Record<string,string|Blob>, query = "") => {
    const form = new FormData()
    for (const [name,value] of Object.entries(parts)) form.append(name,value)
    return fetch(origin + "/stt" + query,{method:"POST",body:form,
      headers:{authorization:"Bearer demo-only","cartesia-version":"2026-08-14","x-vibestack-namespace":"desk"}})
  }
  const file = new Blob([tagged.bytes],{type:"audio/wav"})
  const batch = await transcribe({file,model:"ink-whisper",language:"en","timestamp_granularities[]":"word"})
  expect(await batch.json()).toEqual({type:"transcript",request_id:expect.any(String),text:"Synthetic voice sample",language:"en",
    duration:1.3,words:[{word:"Synthetic",start:0,end:0.55},{word:"voice",start:0.55,end:0.9},{word:"sample",start:0.9,end:1.3}]})
  const words = await (await transcribe({file:new Blob([s16.bytes]),model:"ink-whisper"},"?encoding=pcm_s16le&sample_rate=12000")).json()
  expect(words).toMatchObject({text:"Hello there",duration:2.6})
  expect(words).not.toHaveProperty("words")
  await refused(await call("/stt",{file:"Synthetic voice sample",model:"ink-whisper"}),400)
  await refused(await transcribe({model:"ink-whisper"}),400)
  expect((await refused(await transcribe({file,model:"ink-2"}),400)).error_code).toBe("model_not_found")
  await refused(await transcribe({file,model:"ink-whisper","timestamp_granularities[]":"segment"}),400)

  const open = async (path:string) => {
    const ws = new WebSocket(origin.replace("http","ws") + path,{headers:{"x-vibestack-namespace":"desk"}} as never)
    const inbox:Message[] = []
    const waiting:((message:Message) => void)[] = []
    ws.addEventListener("message",event => {
      const message = JSON.parse(String(event.data)) as Message
      const wake = waiting.shift()
      if (wake) wake(message)
      else inbox.push(message)
    })
    const closed = new Promise(resolve => ws.addEventListener("close",resolve))
    const opened = await new Promise<boolean>(resolve => {
      ws.addEventListener("open",() => resolve(true))
      ws.addEventListener("error",() => resolve(false))
    })
    const next = () => inbox.length ? Promise.resolve(inbox.shift() as Message) : new Promise<Message>(resolve => waiting.push(resolve))
    const take = async (count:number) => { const list:Message[] = []; while (list.length < count) list.push(await next()); return list }
    const send = (data:object|string|Uint8Array<ArrayBuffer>) => ws.send(data instanceof Uint8Array || typeof data === "string" ? data : JSON.stringify(data))
    return {ws,opened,closed,next,take,send}
  }
  const auth = "cartesia_version=2026-08-14&api_key=demo-only"
  expect((await open("/tts/websocket?cartesia_version=2026-08-14&api_key=" + realKey)).opened).toBe(false)
  expect((await open("/tts/websocket?api_key=demo-only")).opened).toBe(false)
  expect((await open("/tts/websocket?" + auth + "&api_key=" + realKey)).opened).toBe(false)
  const voice = await open("/tts/websocket?" + auth)
  expect(voice.opened).toBe(true)
  const say = (context_id:string, transcript:string, extra:object = {}) => voice.send({...speech,transcript,context_id,
    output_format:{container:"raw",encoding:"pcm_s16le",sample_rate:16000},add_timestamps:true,...extra})
  say("ctx-1","Hello there. How ",{continue:true})
  const first = await voice.take(3)
  expect(first.map(event => event.type)).toEqual(["chunk","chunk","timestamps"])
  expect(first[0]).toMatchObject({context_id:"ctx-1",flush_id:0,done:false})
  expect(Buffer.from(String(first[0].data),"base64").byteLength).toBe(0.35 * 16000 * 2)
  expect(first[2]).toMatchObject({word_timestamps:{words:["Hello","there."],start:[0,0.35],end:[0.35,0.75]}})
  say("ctx-1","are you?",{continue:true,flush:true})
  const flushed = await voice.take(5)
  expect(flushed.map(event => event.type)).toEqual(["chunk","chunk","chunk","timestamps","flush_done"])
  expect(flushed[3]).toMatchObject({word_timestamps:{words:["How","are","you?"],start:[0.75,1,1.25]}})
  expect(flushed[4]).toMatchObject({type:"flush_done",flush_done:true,flush_id:0,context_id:"ctx-1"})
  say("ctx-1","Fine.",{continue:true})
  expect((await voice.take(2))[0]).toMatchObject({type:"chunk",flush_id:1})
  say("ctx-1","",{continue:false})
  expect(await voice.next()).toMatchObject({type:"done",done:true,status_code:206,context_id:"ctx-1"})
  say("ctx-2","Wait for it",{continue:true})
  voice.send({context_id:"ctx-2",cancel:true})
  say("ctx-3","Done.")
  expect((await voice.take(3)).map(event => [event.type,event.context_id])).toEqual([["chunk","ctx-3"],["timestamps","ctx-3"],["done","ctx-3"]])
  voice.send({...speech,context_id:"ctx-4",output_format:{container:"wav"}})
  expect(await voice.next()).toMatchObject({type:"error",status_code:400,context_id:"ctx-4"})
  voice.send("not json")
  expect(await voice.next()).toMatchObject({type:"error",status_code:400})
  voice.ws.close()

  await call("/__control/transcript",{transcripts:["Book a table for two"]})
  const query = "&model=ink-whisper&encoding=pcm_s16le&sample_rate=16000"
  expect((await open("/stt/websocket?" + auth + "&model=ink-whisper&sample_rate=16000")).opened).toBe(false)
  const ear = await open("/stt/websocket?" + auth + query)
  ear.send(new Uint8Array(tagged.bytes))
  expect(await ear.next()).toMatchObject({type:"transcript",is_final:true,text:"Synthetic voice sample",request_id:expect.any(String),
    words:[{word:"Synthetic",start:0},{word:"voice"},{word:"sample"}]})
  ear.send(new Uint8Array(s16.bytes.subarray(0,3200)))
  ear.send("finalize")
  expect(await ear.take(2)).toMatchObject([{type:"transcript",is_final:true,text:"Book a table for two",duration:0.1},{type:"flush_done"}])
  ear.send({type:"finalize"})
  expect(await ear.next()).toMatchObject({type:"flush_done"})
  ear.send("hello")
  expect(await ear.next()).toMatchObject({type:"error",status_code:400})
  ear.send(new Uint8Array(s16.bytes.subarray(0,3200)))
  ear.send(new Uint8Array(3200))
  expect(await ear.next()).toMatchObject({type:"transcript",is_final:true,text:"Hello there"})
  ear.send({type:"close"})
  expect(await ear.next()).toMatchObject({type:"done"})
  await ear.closed

  expect((await open("/stt/turns/websocket?" + auth + query)).opened).toBe(false)
  const turns = await open("/stt/turns/websocket?" + auth + "&model=ink-2&encoding=pcm_s16le&sample_rate=16000")
  expect(await turns.next()).toMatchObject({type:"connected",request_id:expect.any(String)})
  turns.send(new Uint8Array(3200))
  turns.send({type:"config",turn:{end_threshold:0.9}})
  expect(await turns.next()).toMatchObject({type:"error",status_code:400})
  turns.send({type:"config",turn:{end_threshold:0.2}})
  turns.send(new Uint8Array(s16.bytes.subarray(0,3200)))
  const started = await turns.next()
  expect(started).toMatchObject({type:"turn.start",turn_id:expect.any(String)})
  const {turn_id} = started
  turns.send(new Uint8Array(3200))
  expect(await turns.take(2)).toMatchObject([{type:"turn.update",transcript:"Hello there",turn_id},
    {type:"turn.end",transcript:"Hello there",turn_id,words:[{word:"Hello",start:0.1,end:0.15},{word:"there",start:0.15,end:0.2}],
      languages:[{language:"en"}]}])
  turns.send(new Uint8Array(s16.bytes.subarray(0,3200)))
  const again = await turns.next()
  expect(again).toMatchObject({type:"turn.start",turn_id:expect.any(String)})
  expect(again.turn_id).not.toBe(turn_id)
  turns.send({type:"close"})
  expect(await turns.take(2)).toMatchObject([{type:"turn.update",turn_id:again.turn_id},{type:"turn.end",turn_id:again.turn_id}])
  await turns.closed
}
