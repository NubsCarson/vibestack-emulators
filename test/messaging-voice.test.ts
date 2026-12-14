// spec/index.md, "Story: Enter a simulation"
import { spawn } from "node:child_process"
import { createHmac, createPublicKey, verify } from "node:crypto"
import { once } from "node:events"
import { readFileSync } from "node:fs"
import { createServer, request, type IncomingHttpHeaders } from "node:http"
import { createInterface } from "node:readline"
import { expect, test } from "vitest"
import { startProvider } from "../emulators/providers.ts"

type Hit = { method:string, path:string, headers:IncomingHttpHeaders, body:string }
type Entry = { service:string, notes:string }

const manifest: { entries:Entry[] } = JSON.parse(readFileSync(new URL("../emulators/manifest.json",import.meta.url),"utf8"))
const note = (service:string, pattern:RegExp) => pattern.exec(manifest.entries.find(e => e.service === service)?.notes ?? "")?.[1] ?? ""

async function receiver(replies:Record<string,string> = {}) {
  const hits: Hit[] = []
  const waiters: (() => void)[] = []
  const server = createServer(async (req,res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const path = req.url ?? "/"
    hits.push({method:req.method ?? "GET",path,headers:req.headers,body:Buffer.concat(chunks).toString("utf8")})
    const reply = replies[path.split("?")[0] ?? ""]
    res.writeHead(200,{"content-type":reply ? "text/xml" : "text/plain"}).end(reply ?? "")
    for (const wake of waiters.splice(0)) wake()
  })
  server.listen(0,"127.0.0.1")
  await once(server,"listening")
  const address = server.address()
  const port = typeof address === "object" && address ? address.port : 0
  const until = async (match:(hit:Hit) => boolean, count = 1): Promise<Hit[]> => {
    for (;;) {
      const found = hits.filter(match)
      if (found.length >= count) return found
      await new Promise<void>(resolve => waiters.push(resolve))
    }
  }
  return { url:(path:string) => `http://127.0.0.1:${port}${path}`, hits, until, close:async () => {
    server.closeAllConnections()
    server.close()
    await once(server,"close")
  } }
}

function rawRequest(origin:string, path:string, host:string) {
  return new Promise<number>((resolve,reject) => {
    const req = request(origin + path,{headers:{host}},res => {
      res.resume()
      resolve(res.statusCode ?? 0)
    })
    req.on("error",reject)
    req.end()
  })
}

const twilioSid = note("twilio",/basic auth: (AC[0-9a-f]{32}):/)
const twilioToken = note("twilio",/basic auth: AC[0-9a-f]{32}:([\w-]+)/)
const twilioBasic = "Basic " + Buffer.from(twilioSid + ":" + twilioToken).toString("base64")
const twilioSignature = (url:string, params:URLSearchParams) => createHmac("sha1",twilioToken)
  .update(url + [...params].sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0).map(([k,v]) => k + v).join("")).digest("base64")

test("Twilio messages, calls, numbers, Lookup and Verify behave like the public API with signed loopback callbacks", async () => {
  const twilio = await startProvider("twilio")
  const hooks = await receiver({
    "/sms":"<Response><Message>Thanks &amp; see you soon</Message></Response>",
    "/voice":`<Response><Gather action="/gathered" numDigits="1"><Say>Press 1</Say></Gather></Response>`,
    "/gathered":"<Response><Say>Goodbye</Say></Response>"
  })
  try {
    const account = `/2010-04-01/Accounts/${twilioSid}`
    const call = async (method:string, path:string, form?:Record<string,string | string[]>, ns = "desk", auth = twilioBasic) => {
      const body = form ? new URLSearchParams(Object.entries(form).flatMap(([k,v]) => (Array.isArray(v) ? v : [v]).map(x => [k,x]))) : undefined
      const response = await fetch(twilio.origin + path,{method,redirect:"error",body,
        headers:{authorization:auth,"x-vibestack-namespace":ns,...(body ? {"content-type":"application/x-www-form-urlencoded"} : {})}})
      return {status:response.status,body:response.status === 204 ? {} : await response.json()}
    }
    const control = async (path:string, payload:object, ns = "desk") => (await fetch(twilio.origin + path,{method:"POST",redirect:"error",
      headers:{"content-type":"application/json","x-vibestack-namespace":ns},body:JSON.stringify(payload)})).json()
    const refused = (result:{status:number,body:{code?:number}}, status:number, code:number) => {
      expect(result.status,JSON.stringify(result.body)).toBe(status)
      expect(result.body).toMatchObject({code,status,more_info:`https://www.twilio.com/docs/errors/${code}`,message:expect.any(String)})
    }

    refused(await call("GET",account + "/Messages.json",undefined,"desk",""),401,20003)
    refused(await call("GET",account + "/Messages.json",undefined,"desk","Basic " + Buffer.from(twilioSid + ":wrong").toString("base64")),401,20003)
    expect(await rawRequest(twilio.origin,account + "/Messages.json","attacker.example:80")).toBe(403)
    for (const site of [["origin","http://attacker.example"],["sec-fetch-site","cross-site"]] as const) {
      const crossSite = {[site[0]]:site[1],"content-type":"text/plain","x-vibestack-namespace":"desk"}
      expect((await fetch(twilio.origin + account + "/Calls.json",{method:"POST",headers:{...crossSite,authorization:twilioBasic},
        body:"To=%2B15555550123&From=%2B12065550101&Url=" + encodeURIComponent(hooks.url("/voice"))})).status).toBe(403)
      expect((await fetch(twilio.origin + "/__control/inbound",{method:"POST",headers:crossSite,body:"{}"})).status).toBe(403)
    }
    expect((await call("GET",account + "/Calls.json")).body.calls).toEqual([])
    refused(await call("GET","/2010-04-01/Accounts/AC00000000000000000000000000000000/Messages.json"),404,20404)

    const send = {From:"+12065550100",To:"+15555550123",Body:"Your table is ready",StatusCallback:hooks.url("/status?run=1")}
    refused(await call("POST",account + "/Messages.json",{...send,To:""}),400,21604)
    refused(await call("POST",account + "/Messages.json",{...send,From:"+15555550999"}),400,21606)
    refused(await call("POST",account + "/Messages.json",{...send,To:"5550123"}),400,21211)
    refused(await call("POST",account + "/Messages.json",{...send,Body:""}),400,21602)
    refused(await call("POST",account + "/Messages.json",{...send,Body:"x".repeat(1601)}),400,21617)
    refused(await call("POST",account + "/Messages.json",{...send,StatusCallback:"https://hooks.example.com/status"}),400,21609)
    const created = await call("POST",account + "/Messages.json",send)
    expect(created).toMatchObject({status:201,body:{status:"queued",direction:"outbound-api",to:send.To,from:send.From,body:send.Body,
      num_segments:"1",account_sid:twilioSid,api_version:"2010-04-01",date_sent:null,error_code:null,sid:expect.stringMatching(/^SM[0-9a-f]{32}$/)}})
    const sid = created.body.sid as string
    expect(created.body.date_created).toMatch(/^\w{3}, \d{2} \w{3} \d{4} \d{2}:\d{2}:\d{2} \+0000$/)
    expect((await call("GET",`${account}/Messages/${sid}.json`)).body).toMatchObject({status:"sent",date_sent:expect.any(String)})
    const [sentHook] = await hooks.until(hit => hit.path.startsWith("/status"))
    const sentParams = new URLSearchParams(sentHook?.body)
    expect(Object.fromEntries(sentParams)).toMatchObject({MessageSid:sid,MessageStatus:"sent",AccountSid:twilioSid,To:send.To,From:send.From})
    expect(sentHook?.headers["x-twilio-signature"]).toBe(twilioSignature(hooks.url("/status?run=1"),sentParams))
    expect(sentHook?.headers["i-twilio-idempotency-token"]).toEqual(expect.any(String))
    expect((await call("GET",`${account}/Messages/${sid}.json`)).body.status).toBe("delivered")
    const statuses = await hooks.until(hit => hit.path.startsWith("/status"),2)
    expect(statuses.map(hit => new URLSearchParams(hit.body).get("MessageStatus"))).toEqual(["sent","delivered"])
    expect((await call("GET",`${account}/Messages/${sid}.json`)).body.status).toBe("delivered")
    refused(await call("GET",`${account}/Messages/SM00000000000000000000000000000000.json`),404,20404)

    const second = await call("POST",account + "/Messages.json",{...send,Body:"Second"})
    refused(await call("DELETE",`${account}/Messages/${second.body.sid}.json`),400,20009)
    const forced = await control("/__control/advance",{Sid:second.body.sid,Status:"undelivered"})
    expect(forced).toMatchObject({ok:true,message:{status:"undelivered",error_code:30003},deliveries:[{event:"message.sent",status:200},{event:"message.undelivered",status:200}]})
    expect(await control("/__control/advance",{Sid:second.body.sid,Status:"delivered"})).toMatchObject({ok:false})
    const first = await call("GET",account + "/Messages.json?PageSize=1")
    expect(first.body).toMatchObject({page:0,page_size:1,messages:[{sid:second.body.sid}],next_page_uri:expect.stringContaining("Page=1")})
    expect((await call("GET",first.body.next_page_uri)).body).toMatchObject({page:1,messages:[{sid}],next_page_uri:null,previous_page_uri:expect.any(String)})
    expect((await call("DELETE",`${account}/Messages/${second.body.sid}.json`)).status).toBe(204)

    const numbers = await call("GET",account + "/IncomingPhoneNumbers.json?PhoneNumber=%2B12065550100")
    const number = numbers.body.incoming_phone_numbers[0]
    expect(number).toMatchObject({phone_number:"+12065550100",sms_url:"",capabilities:{sms:true,voice:true}})
    refused(await call("POST",`${account}/IncomingPhoneNumbers/${number.sid}.json`,{SmsUrl:"https://hooks.example.com/sms"}),400,21205)
    expect((await call("POST",`${account}/IncomingPhoneNumbers/${number.sid}.json`,{SmsUrl:hooks.url("/sms")})).body.sms_url).toBe(hooks.url("/sms"))
    expect(await control("/__control/inbound",{From:"+15555550123",To:"+19995550100",Body:"hi"})).toMatchObject({ok:false})
    const inbound = await control("/__control/inbound",{From:"+15555550123",To:"+12065550100",Body:"Is the patio open?"})
    expect(inbound).toMatchObject({ok:true,delivery:{event:"message.received",status:200},replies:[expect.stringMatching(/^SM/)]})
    const smsHook = hooks.hits.find(hit => hit.path === "/sms")
    const smsParams = new URLSearchParams(smsHook?.body)
    expect(Object.fromEntries(smsParams)).toMatchObject({Body:"Is the patio open?",From:"+15555550123",To:"+12065550100",SmsStatus:"received",MessageSid:inbound.sid})
    expect(smsHook?.headers["x-twilio-signature"]).toBe(twilioSignature(hooks.url("/sms"),smsParams))
    expect((await call("GET",`${account}/Messages/${inbound.replies[0]}.json`)).body).toMatchObject({body:"Thanks & see you soon",direction:"outbound-reply",to:"+15555550123"})
    expect((await call("GET",`${account}/Messages/${inbound.sid}.json`)).body).toMatchObject({direction:"inbound",status:"received"})

    const dial = {To:"+15555550123",From:"+12065550101",Url:hooks.url("/voice"),StatusCallback:hooks.url("/call-status"),
      StatusCallbackEvent:["initiated","ringing","answered","completed"]}
    refused(await call("POST",account + "/Calls.json",{...dial,To:""}),400,21201)
    refused(await call("POST",account + "/Calls.json",{...dial,From:"+15555550999"}),400,21210)
    refused(await call("POST",account + "/Calls.json",{...dial,Url:""}),400,21205)
    refused(await call("POST",account + "/Calls.json",{...dial,Url:"https://twiml.example.com/voice"}),400,21205)
    const placed = await call("POST",account + "/Calls.json",dial)
    expect(placed).toMatchObject({status:201,body:{status:"queued",direction:"outbound-api",sid:expect.stringMatching(/^CA[0-9a-f]{32}$/),to_formatted:"(555) 555-0123"}})
    const callSid = placed.body.sid as string
    await hooks.until(hit => hit.path === "/call-status")
    expect((await call("GET",`${account}/Calls/${callSid}.json`)).body.status).toBe("ringing")
    await hooks.until(hit => hit.path === "/call-status",2)
    expect(await control("/__control/advance",{Sid:callSid})).toMatchObject({ok:true,call:{status:"in-progress",start_time:expect.any(String)},
      deliveries:[{event:"call.answered",status:200},{event:"call.twiml",status:200}]})
    const [twiml] = await hooks.until(hit => hit.path === "/voice")
    const twimlParams = new URLSearchParams(twiml?.body)
    expect(Object.fromEntries(twimlParams)).toMatchObject({CallSid:callSid,CallStatus:"in-progress",From:dial.From,To:dial.To})
    expect(twiml?.headers["x-twilio-signature"]).toBe(twilioSignature(hooks.url("/voice"),twimlParams))
    expect((await call("GET",`${account}/Calls/${callSid}.json`)).body.status).toBe("in-progress")
    const waiting = JSON.stringify(await (await fetch(twilio.origin + "/__control/state",{headers:{"x-vibestack-namespace":"desk"}})).json())
    expect(waiting).toContain(hooks.url("/gathered"))
    expect(waiting).not.toContain("Press 1")
    expect(await control("/__control/advance",{Sid:callSid,Digits:"1"})).toMatchObject({ok:true,call:{status:"completed",duration:expect.any(String)},
      deliveries:[{event:"call.gather",status:200},{event:"call.completed",status:200}]})
    expect(new URLSearchParams(hooks.hits.find(hit => hit.path === "/gathered")?.body).get("Digits")).toBe("1")
    const progress = (await hooks.until(hit => hit.path === "/call-status",4)).map(hit => Object.fromEntries(new URLSearchParams(hit.body)))
    expect(progress.map(p => p.CallStatus)).toEqual(["initiated","ringing","in-progress","completed"])
    expect(progress.map(p => p.SequenceNumber)).toEqual(["0","1","2","3"])
    expect(progress[3]).toMatchObject({CallDuration:expect.stringMatching(/^\d+$/),CallbackSource:"call-progress-events"})
    refused(await call("POST",`${account}/Calls/${callSid}.json`,{Url:hooks.url("/voice")}),400,21220)
    const queued = await call("POST",account + "/Calls.json",{...dial,StatusCallbackEvent:[]})
    expect((await call("POST",`${account}/Calls/${queued.body.sid}.json`,{Status:"canceled"})).body.status).toBe("canceled")
    expect((await call("GET",account + "/Calls.json?Status=canceled")).body.calls).toEqual([expect.objectContaining({sid:queued.body.sid})])

    expect((await call("GET","/v2/PhoneNumbers/%2B15555550123?Fields=line_type_intelligence")).body).toMatchObject({
      valid:true,country_code:"US",calling_country_code:"1",national_format:"(555) 555-0123",phone_number:"+15555550123",
      line_type_intelligence:{type:"mobile",carrier_name:expect.any(String),error_code:null}})
    expect((await call("GET","/v2/PhoneNumbers/%2B18005550199?Fields=line_type_intelligence")).body.line_type_intelligence.type).toBe("tollFree")
    expect((await call("GET","/v2/PhoneNumbers/%2B1555")).body).toMatchObject({valid:false,validation_errors:["TOO_SHORT"],line_type_intelligence:null})
    refused(await call("GET","/v2/PhoneNumbers/%2B15555550123?Fields=horoscope"),400,60200)

    const service = await call("POST","/v2/Services",{FriendlyName:"Sign-in codes",CodeLength:"4"})
    expect(service).toMatchObject({status:201,body:{sid:expect.stringMatching(/^VA[0-9a-f]{32}$/),code_length:4}})
    const verifications = `/v2/Services/${service.body.sid}/Verifications`
    refused(await call("POST",verifications,{To:"+15555550123",Channel:"pigeon"}),400,60200)
    refused(await call("POST",verifications,{To:"not-a-number",Channel:"sms"}),400,60200)
    refused(await call("POST","/v2/Services/VA00000000000000000000000000000000/Verifications",{To:"+15555550123",Channel:"sms"}),404,20404)
    const started = await call("POST",verifications,{To:"+15555550123",Channel:"sms"})
    expect(started).toMatchObject({status:201,body:{status:"pending",valid:false,channel:"sms",send_code_attempts:[{channel:"sms"}]}})
    for (let i = 0; i < 4; i += 1) expect((await call("POST",verifications,{To:"+15555550123",Channel:"sms"})).body.sid).toBe(started.body.sid)
    refused(await call("POST",verifications,{To:"+15555550123",Channel:"sms"}),429,60203)
    const check = `/v2/Services/${service.body.sid}/VerificationCheck`
    const code = note("twilio",/Verify test code (\d+)/)
    expect((await call("POST",check,{To:"+15555550123",Code:"0000"})).body).toMatchObject({status:"pending",valid:false})
    expect((await call("POST",check,{To:"+15555550123",Code:code.slice(0,4)})).body).toMatchObject({status:"approved",valid:true,sid:started.body.sid})
    refused(await call("POST",check,{To:"+15555550123",Code:code.slice(0,4)}),404,20404)
    refused(await call("GET",`${verifications}/${started.body.sid}`),404,20404)
    const email = await call("POST",verifications,{To:"guest@example.test",Channel:"email"})
    for (let i = 0; i < 5; i += 1) expect((await call("POST",check,{VerificationSid:email.body.sid,Code:"999999"})).body.valid).toBe(false)
    refused(await call("POST",check,{VerificationSid:email.body.sid,Code:code.slice(0,4)}),429,60202)
    expect((await call("POST",`${verifications}/${email.body.sid}`,{Status:"canceled"})).body.status).toBe("canceled")
    refused(await call("POST",verifications,{To:"+15555550123",Channel:"sms"},"other"),404,20404)

    expect((await call("GET",account + "/Messages.json",undefined,"other")).body.messages).toEqual([])
    const log = JSON.stringify(await (await fetch(twilio.origin + "/__control/requests",{headers:{"x-vibestack-namespace":"desk"}})).json())
    expect(log).toContain("/Messages.json")
    expect(log).not.toContain(twilioToken)
    expect(JSON.stringify(twilio.getState("desk"))).not.toContain(twilioToken)
    expect((await fetch(twilio.origin + "/__control/reset",{method:"POST",headers:{"x-vibestack-namespace":"desk"}})).status).toBe(200)
    expect((await call("GET",account + "/Messages.json")).body.messages).toEqual([])
    expect((await call("GET",account + "/IncomingPhoneNumbers.json")).body.incoming_phone_numbers[0].sms_url).toBe("")
  } finally {
    await hooks.close()
    await twilio.stop()
  }
},60000)

test("Telnyx Call Control dials, answers, speaks, gathers, plays, transfers and hangs up with Ed25519-signed webhooks", async () => {
  const telnyx = await startProvider("telnyx")
  const hooks = await receiver()
  try {
    const key = createPublicKey({key:{kty:"OKP",crv:"Ed25519",x:Buffer.from(note("telnyx",/public key ([\w+/=]+)\./),"base64").toString("base64url")},format:"jwk"})
    const bearer = "Bearer " + note("telnyx",/authorization: Bearer ([\w-]+)/)
    const api = async (method:string, path:string, payload?:object, ns = "desk", auth = bearer) => {
      const response = await fetch(telnyx.origin + "/v2" + path,{method,redirect:"error",
        headers:{authorization:auth,"content-type":"application/json","x-vibestack-namespace":ns},...(payload ? {body:JSON.stringify(payload)} : {})})
      return {status:response.status,body:await response.json()}
    }
    const control = async (path:string, payload:object) => (await fetch(telnyx.origin + path,{method:"POST",redirect:"error",
      headers:{"content-type":"application/json","x-vibestack-namespace":"desk"},body:JSON.stringify(payload)})).json()
    const refused = (result:{status:number,body:{errors?:{code:string}[]}}, status:number, code:string) => {
      expect(result.status,JSON.stringify(result.body)).toBe(status)
      expect(result.body.errors?.[0]).toMatchObject({code,title:expect.any(String),detail:expect.any(String)})
    }
    const events = (count:number) => hooks.until(() => true,count).then(hits => hits.map(hit => {
      expect(verify(null,Buffer.from(`${String(hit.headers["telnyx-timestamp"])}|${hit.body}`),key,Buffer.from(String(hit.headers["telnyx-signature-ed25519"]),"base64"))).toBe(true)
      return JSON.parse(hit.body).data as {event_type:string,payload:Record<string,unknown>}
    }))

    refused(await api("GET","/calls/v3:missing",undefined,"desk","Bearer KEY_wrong"),401,"10009")
    refused(await api("PATCH","/call_control_applications/2000000000000000001",{webhook_event_url:"https://hooks.example.com/telnyx"}),422,"10015")
    expect((await api("PATCH","/call_control_applications/2000000000000000001",{webhook_event_url:hooks.url("/telnyx")})).body.data)
      .toMatchObject({record_type:"call_control_application",webhook_event_url:hooks.url("/telnyx")})
    const dial = {connection_id:"2000000000000000001",to:"+15555550123",from:"+12065550100",client_state:Buffer.from("order-7").toString("base64")}
    refused(await api("POST","/calls",{...dial,to:undefined}),422,"10004")
    refused(await api("POST","/calls",{...dial,to:"5550123"}),422,"10016")
    refused(await api("POST","/calls",{...dial,connection_id:"1"}),422,"10015")
    refused(await api("POST","/calls",{...dial,client_state:"not base64!"}),422,"90017")
    const placed = await api("POST","/calls",dial)
    expect(placed).toMatchObject({status:200,body:{data:{record_type:"call",is_alive:false,call_control_id:expect.stringMatching(/^v3:/),client_state:dial.client_state}}})
    const id = placed.body.data.call_control_id as string
    expect((await events(1))[0]).toMatchObject({event_type:"call.initiated",payload:{call_control_id:id,direction:"outgoing",state:"bridging",client_state:dial.client_state}})
    const action = (name:string, payload:object = {}, callId = id) => api("POST",`/calls/${encodeURIComponent(callId)}/actions/${name}`,payload)
    refused(await action("speak",{payload:"Hello",voice:"female"}),422,"90034")
    refused(await action("answer"),422,"90102")
    refused(await action("speak",{payload:"Hello",voice:"female"},"v3:unknown"),422,"90015")
    expect(await control("/__control/advance",{call_control_id:id,event:"answered"})).toMatchObject({ok:true,deliveries:[{event:"call.answered",status:200}]})
    refused(await action("speak",{payload:"Hello"}),422,"10004")
    refused(await action("speak",{payload:"",voice:"female"}),422,"90010")
    expect(await action("speak",{payload:"Your order is ready",voice:"female",command_id:"speak-1"})).toEqual({status:200,body:{data:{result:"ok"}}})
    expect(await action("speak",{payload:"Your order is ready",voice:"female",command_id:"speak-1"})).toEqual({status:200,body:{data:{result:"ok"}}})
    expect((await events(4)).slice(2).map(e => e.event_type)).toEqual(["call.speak.started","call.speak.ended"])
    refused(await action("gather_using_speak",{payload:"Enter your code",voice:"female",maximum_digits:200}),422,"90023")
    expect((await action("gather_using_speak",{payload:"Enter your code",voice:"female",maximum_digits:4,client_state:Buffer.from("gather").toString("base64")})).status).toBe(200)
    expect(await control("/__control/advance",{call_control_id:id,event:"gather",digits:"12#"})).toMatchObject({ok:true,deliveries:[{event:"call.gather.ended"}]})
    expect((await events(5))[4]).toMatchObject({event_type:"call.gather.ended",payload:{digits:"12",status:"valid",client_state:Buffer.from("gather").toString("base64")}})
    refused(await action("playback_start",{}),422,"10004")
    expect((await action("playback_start",{audio_url:"https://media.example.com/hold.mp3"})).status).toBe(200)
    expect((await events(7)).slice(5).map(e => [e.event_type,e.payload.status ?? null])).toEqual([["call.playback.started",null],["call.playback.ended","completed"]])
    expect((await action("transfer",{to:"+15555550188"})).status).toBe(200)
    const leg = (await events(8))[7]
    expect(leg).toMatchObject({event_type:"call.initiated",payload:{to:"+15555550188",direction:"outgoing"}})
    await control("/__control/advance",{call_control_id:leg?.payload.call_control_id,event:"answered"})
    expect((await events(11)).slice(8).map(e => e.event_type)).toEqual(["call.answered","call.bridged","call.bridged"])
    expect((await action("hangup")).status).toBe(200)
    expect((await events(12))[11]).toMatchObject({event_type:"call.hangup",payload:{hangup_cause:"normal_clearing",hangup_source:"caller",state:"hangup"}})
    refused(await action("speak",{payload:"Hello",voice:"female"}),422,"90018")
    expect((await api("GET",`/calls/${encodeURIComponent(id)}`)).body.data).toMatchObject({is_alive:false,end_time:expect.any(String)})

    const ringing = await control("/__control/inbound",{from:"+15555550177",to:"+12065550100"})
    expect(ringing).toMatchObject({ok:true,deliveries:[{event:"call.initiated",status:200}]})
    expect((await events(13))[12]).toMatchObject({payload:{direction:"incoming",state:"parked",from:"+15555550177"}})
    expect((await action("answer",{client_state:Buffer.from("desk").toString("base64")},ringing.call.call_control_id)).status).toBe(200)
    expect((await events(14))[13]).toMatchObject({event_type:"call.answered",payload:{client_state:Buffer.from("desk").toString("base64")}})
    refused(await action("answer",{},ringing.call.call_control_id),422,"90102")

    refused(await api("GET",`/calls/${encodeURIComponent(id)}`,undefined,"other"),404,"10005")
    const state = async () => (await fetch(telnyx.origin + "/__control/state",{headers:{"x-vibestack-namespace":"desk"}})).json()
    expect(JSON.stringify(await state())).not.toContain(bearer.slice(7))
    expect((await fetch(telnyx.origin + "/__control/reset",{method:"POST",headers:{"x-vibestack-namespace":"desk"}})).status).toBe(200)
    expect((await state()).state).toMatchObject({calls:[],applications:[{webhookUrl:null}]})
  } finally {
    await hooks.close()
    await telnyx.stop()
  }
},60000)

test("Blooio v4 sends messages, tracks status, lists chats and signs inbound and status webhooks", async () => {
  const blooio = await startProvider("blooio")
  const hooks = await receiver()
  try {
    const bearer = "Bearer " + note("blooio",/authorization: Bearer ([\w-]+)/)
    const api = async (method:string, path:string, payload?:object, headers:Record<string,string> = {}, ns = "desk") => {
      const response = await fetch(blooio.origin + "/v4" + path,{method,redirect:"error",
        headers:{authorization:bearer,"content-type":"application/json","x-vibestack-namespace":ns,...headers},...(payload ? {body:JSON.stringify(payload)} : {})})
      return {status:response.status,body:response.status === 204 ? {} : await response.json()}
    }
    const control = async (path:string, payload:object) => (await fetch(blooio.origin + path,{method:"POST",redirect:"error",
      headers:{"content-type":"application/json","x-vibestack-namespace":"desk"},body:JSON.stringify(payload)})).json()
    const refused = (result:{status:number,body:{error?:{code:string}}}, status:number, code:string) => {
      expect(result.status,JSON.stringify(result.body)).toBe(status)
      expect(result.body.error).toMatchObject({code,message:expect.any(String)})
    }
    const secret = note("blooio",/signing_secret is ([\w-]+)\./)
    const events = (count:number) => hooks.until(() => true,count).then(hits => hits.map(hit => {
      const [, t, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(String(hit.headers["x-blooio-signature"])) ?? []
      expect(createHmac("sha256",secret).update(`${t}.${hit.body}`).digest("hex")).toBe(v1)
      expect(hit.headers["x-blooio-delivery"]).toMatch(/^dlv_/)
      return JSON.parse(hit.body) as {type:string,data:Record<string,unknown>}
    }))

    expect(await api("GET","/chats",undefined,{authorization:"Bearer nope"})).toEqual({status:401,body:{error:"Unauthorized",message:"Missing or invalid API key",status:401}})
    refused(await api("POST","/webhooks",{url:"https://hooks.example.com/blooio"}),422,"invalid_url")
    refused(await api("POST","/webhooks",{url:hooks.url("/blooio"),event_types:["message.sent"]}),422,"event_types_retired")
    refused(await api("POST","/webhooks",{url:hooks.url("/blooio"),api_version:"1999-01-01"}),422,"invalid_api_version")
    const webhook = await api("POST","/webhooks",{url:hooks.url("/blooio")})
    expect(webhook).toMatchObject({status:201,body:{data:{id:expect.stringMatching(/^wh_/),status:"active",event_types:["*"],signing_secret:secret}}})
    expect((await api("GET","/webhooks")).body.data[0]).not.toHaveProperty("signing_secret")

    refused(await api("POST","/messages",{to:"+15555550123"}),422,"invalid_content")
    refused(await api("POST","/messages",{to:"+15555550123",text:7}),422,"invalid_content")
    refused(await api("POST","/messages",{to:"Riley",text:"Hi"}),422,"invalid_recipient")
    refused(await api("POST","/messages",{to:"+15555550123",text:"Hi",from:"+19995550000"}),422,"no_reachable_channel")
    expect(await api("POST","/messages",{to:"+15555550123",text:"Preview",dry_run:true})).toMatchObject({status:200,body:{dry_run:true,would_send:true}})
    const sent = await api("POST","/messages",{to:"+15555550124",text:"Your order shipped"},{"idempotency-key":"order-1"})
    expect(sent).toMatchObject({status:201,body:{id:expect.stringMatching(/^msg_/),chat_id:expect.stringMatching(/^chat_/),status:"queued",protocol:"pending",direction:"outbound",to:"+15555550124",error:{code:null,message:null}}})
    expect((await api("POST","/messages",{to:"+15555550124",text:"Your order shipped"},{"idempotency-key":"order-1"})).body.id).toBe(sent.body.id)
    refused(await api("POST","/messages",{to:"+15555550124",text:"Different"},{"idempotency-key":"order-1"}),409,"idempotency_key_reused")
    const status = `/chats/${sent.body.chat_id}/messages/${sent.body.id}/status`
    expect((await api("GET",status)).body.data).toMatchObject({id:sent.body.id,status:"sent",protocol:"imessage",error:null})
    await events(1)
    expect((await api("GET",status)).body.data.status).toBe("delivered")
    expect((await events(2)).map(e => [e.type,e.data.status,e.data.message_id])).toEqual([["message.sent","sent",sent.body.id],["message.delivered","delivered",sent.body.id]])
    refused(await api("GET",`/chats/${sent.body.chat_id}/messages/msg_missing/status`),404,"not_found")
    refused(await api("GET","/chats/chat_missing/messages"),404,"not_found")

    const failing = await api("POST",`/chats/${sent.body.chat_id}/messages`,{text:"Second note"})
    expect(failing.body).toMatchObject({chat_id:sent.body.chat_id,to:"+15555550124"})
    expect(await control("/__control/advance",{message_id:failing.body.id,status:"failed"})).toMatchObject({ok:true,message:{status:"failed",error:{code:"undeliverable"}}})
    expect((await events(3))[2]).toMatchObject({type:"message.failed",data:{error:{code:"undeliverable"}}})
    expect(await control("/__control/advance",{message_id:failing.body.id,status:"delivered"})).toMatchObject({ok:false})

    const inbound = await control("/__control/inbound",{from:"guest@example.test",text:"Can I change the address?"})
    expect(inbound).toMatchObject({ok:true,deliveries:[{event:"message.received",status:200}]})
    expect((await events(4))[3]).toMatchObject({type:"message.received",api_version:"2026-10-01",data:{kind:"received",direction:"inbound",
      status:"received",text:"Can I change the address?",sender:"guest@example.test",contact:{identifier:"guest@example.test"}}})
    const page = await api("GET","/chats?limit=1")
    expect(page.body).toMatchObject({data:[{id:inbound.message.chat_id,contact:{identifier:"guest@example.test"},state:"open"}],has_more:true,next_cursor:expect.any(String)})
    expect((await api("GET","/chats?limit=1&cursor=" + page.body.next_cursor)).body).toMatchObject({data:[{id:sent.body.chat_id}],has_more:false,next_cursor:null})
    refused(await api("GET","/chats?limit=500"),422,"invalid_parameter")
    expect((await api("GET",`/chats/${sent.body.chat_id}/messages`)).body.data.map((m:{id:string}) => m.id)).toEqual([failing.body.id,sent.body.id])
    expect((await api("DELETE",`/webhooks/${webhook.body.data.id}`)).status).toBe(204)

    expect((await api("GET","/chats",undefined,{},"other")).body.data).toEqual([])
    expect((await fetch(blooio.origin + "/__control/reset",{method:"POST",headers:{"x-vibestack-namespace":"desk"}})).status).toBe(200)
    expect((await api("GET","/chats")).body.data).toEqual([])
  } finally {
    await hooks.close()
    await blooio.stop()
  }
},60000)

test.each([
  ["twilio",{},["TWILIO_BASE_URL"]],
  ["telnyx",{TELNYX_BASE_URL:"/v2"},["TELNYX_API_ORIGIN"]],
  ["blooio",{BLOOIO_BASE_URL:"/v4"},["BLOOIO_API_ORIGIN"]]
] as const)("the %s launch advertises the base URLs its clients read", async (service,paths,origins) => {
  const child = spawn(process.execPath,["emulators/providers.ts",service,"--json"],{cwd:new URL("../",import.meta.url),env:{PORT:"0"},stdio:["ignore","pipe","inherit"]})
  const closed = once(child,"close")
  const lines = createInterface({input:child.stdout})
  try {
    const [line] = await once(lines,"line",{signal:AbortSignal.timeout(30000)})
    const {origin,environment} = JSON.parse(line)
    expect(environment).toEqual({...Object.fromEntries(origins.map(name => [name,origin])),
      ...Object.fromEntries(Object.entries(paths).map(([name,path]) => [name,origin + path]))})
    expect((await fetch(origin + "/__control/state",{redirect:"error"})).status).toBe(200)
  } finally {
    lines.close()
    child.kill()
    await closed
  }
},60000)
