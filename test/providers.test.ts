// spec/index.md, "Story: Enter a simulation"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { createPublicKey, verify } from "node:crypto"
import { createInterface } from "node:readline"
import { test, expect } from "vitest"
import { startProvider } from "../emulators/providers.ts"

test.each(["google","grocery","rides","cartesia","google-places","openai","cerebras","cloudflare-ai"])(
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
        expect(await json("/idp/v1/products/products_link",{title:"Test basket",line_items:[{name:"Oats",quantity:1}]}))
          .toMatchObject({item_count:1,products_link_url:expect.stringMatching(/^https:\/\/instacart\.test\//)})
      } else if (id === "rides") {
        expect((await call("/v1/quotes",{})).status).toBe(400)
        expect(await json("/v1/quotes",{pickup:{latitude:37,longitude:-122},dropoff:{latitude:38,longitude:-122}})).toMatchObject({fareCents:2450})
      } else if (id === "cartesia") {
        expect(await json("/voices")).toHaveProperty("data")
        const wav = await call("/tts/bytes",{transcript:"Synthetic voice sample"})
        expect(wav.status).toBe(200)
        expect(Buffer.from(await wav.arrayBuffer()).subarray(0,4).toString()).toBe("RIFF")
      } else if (id === "google-places") {
        expect(await json("/v1/places:searchText",{textQuery:"plumber"})).toMatchObject({places:expect.arrayContaining([expect.objectContaining({id:"place-riverview-plumbing"})])})
      } else {
        const route = id === "cloudflare-ai" ? "/client/v4/accounts/demo/ai/v1/chat/completions" : "/v1/chat/completions"
        expect(await json(route,{model:"demo",messages:[{role:"user",content:"Hello"}]})).toHaveProperty("choices")
        await inferenceJourney(id,route,call,json)
      }
      const history = await json("/__control/requests")
      expect(history).toMatchObject({requests:expect.arrayContaining([expect.objectContaining({namespace:"desk"})])})
      expect(JSON.stringify(history)).not.toContain("demo-only")
      expect(JSON.stringify(history)).not.toContain("emu-default-token")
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
  }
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
