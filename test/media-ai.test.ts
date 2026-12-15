// spec/index.md, "Story: Enter a simulation"
import { createHash, createHmac } from "node:crypto"
import { createServer, request, type IncomingHttpHeaders } from "node:http"
import { once } from "node:events"
import type { AddressInfo } from "node:net"
import { test, expect } from "vitest"
import { createPngFixture, createWavFixture } from "vibestack/emulate"
import { startProvider } from "../emulators/providers.ts"

type Init = { method?:string, headers?:Record<string,string>, body?:BodyInit, ns?:string }

function client(origin:string, base:Record<string,string>) {
  const send = (path:string, init:Init = {}) => fetch(origin + path,{redirect:"error",method:init.method ?? (init.body ? "POST" : "GET"),
    headers:{"x-vibestack-namespace":init.ns ?? "desk",...base,...init.headers},...(init.body ? {body:init.body} : {})})
  const json = async (path:string, status:number, init:Init = {}) => {
    const response = await send(path,init)
    const text = await response.text()
    expect(response.status,path + " " + text).toBe(status)
    return text ? JSON.parse(text) : undefined
  }
  const post = (path:string, data:unknown, status = 200, init:Init = {}) =>
    json(path,status,{...init,body:JSON.stringify(data),headers:{"content-type":"application/json",...init.headers}})
  const bytes = async (path:string, init:Init = {}) => {
    const response = await send(path,init)
    expect(response.status,path).toBe(200)
    return { type:response.headers.get("content-type"), headers:response.headers, data:Buffer.from(await response.arrayBuffer()) }
  }
  return { send, json, post, bytes }
}

async function receiver(answer = true) {
  const calls: { headers:IncomingHttpHeaders, body:string }[] = []
  const waiting: (() => void)[] = []
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on("data", chunk => chunks.push(chunk))
    req.on("end", () => {
      calls.push({ headers:req.headers, body:Buffer.concat(chunks).toString("utf8") })
      for (const wake of waiting.splice(0)) wake()
      if (answer) res.writeHead(204).end()
    })
  })
  server.listen(0,"127.0.0.1")
  await once(server,"listening")
  const arrived = async (count:number) => { while (calls.length < count) await new Promise<void>(wake => waiting.push(wake)) }
  const close = () => {
    server.closeAllConnections()
    return new Promise(done => server.close(done))
  }
  return { calls, arrived, url:"http://127.0.0.1:" + String((server.address() as AddressInfo).port) + "/hook", close }
}

const forged = (origin:string, path:string, headers:Record<string,string>, body = "") => new Promise<number>((done, fail) => {
  const req = request(origin + path,{method:body ? "POST" : "GET",headers:{"content-type":"application/json",...headers}},res => {
    res.resume()
    done(res.statusCode ?? 0)
  })
  req.on("error",fail)
  req.end(body)
})

const part = (data:Uint8Array, name:string, type = ""): [Blob,string] => [new Blob([new Uint8Array(data)],{type}),name]

const form = (fields:Record<string,string | Blob | [Blob,string]>) => {
  const data = new FormData()
  for (const [key,value] of Object.entries(fields)) {
    if (Array.isArray(value)) data.append(key,value[0],value[1])
    else data.append(key,value)
  }
  return data
}

test("ElevenLabs speaks every output format, aligns characters, refuses bad requests and isolates namespaces", async () => {
  const server = await startProvider("elevenlabs")
  try {
    const api = client(server.origin,{"xi-api-key":"sim-elevenlabs-api-key"})
    const bare = client(server.origin,{})
    expect(await bare.json("/v1/models",401)).toEqual({detail:{status:"needs_authorization",message:expect.any(String)}})
    expect(await forged(server.origin,"/v1/voices",{host:"evil.example","xi-api-key":"sim-elevenlabs-api-key"})).toBe(403)
    expect(await forged(server.origin,"/v1/voices",{origin:"https://evil.example","xi-api-key":"sim-elevenlabs-api-key"})).toBe(403)
    expect(await forged(server.origin,"/v1/voices",{"xi-api-key":"sim-elevenlabs-api-key"})).toBe(200)
    expect(await bare.json("/v1/models",401,{headers:{"xi-api-key":"sk_live_real"}})).toEqual({detail:{status:"invalid_api_key",message:"Invalid API key"}})
    const models = await api.json("/v1/models",200)
    expect(models).toEqual(expect.arrayContaining([expect.objectContaining({model_id:"eleven_multilingual_v2",can_do_text_to_speech:true})]))
    const { voices } = await api.json("/v1/voices",200)
    expect(voices.length).toBeGreaterThan(2)
    const voice = voices[0].voice_id
    expect(await api.json("/v1/voices/" + voice,200)).toMatchObject({voice_id:voice,category:"premade"})
    expect(await api.json("/v1/voices/missing",404)).toMatchObject({detail:{status:"voice_not_found"}})
    const preview = await bare.bytes(new URL(voices[0].preview_url).pathname)
    expect(preview.data.subarray(0,3).toString()).toBe("ID3")
    const first = await api.json("/v2/voices?page_size=2",200)
    expect(first).toMatchObject({has_more:true,total_count:voices.length,next_page_token:expect.any(String)})
    const second = await api.json("/v2/voices?page_size=2&next_page_token=" + first.next_page_token,200)
    expect(second.voices[0].voice_id).not.toBe(first.voices[0].voice_id)
    expect((await api.json("/v2/voices?search=juniper",200)).voices).toHaveLength(1)
    expect(await api.json("/v2/voices?page_size=500",422)).toMatchObject({detail:[{loc:["query","page_size"]}]})

    const text = "Hello from the local voice."
    const speak = async (format:string, suffix = "") => {
      const response = await api.send("/v1/text-to-speech/" + voice + suffix + "?output_format=" + format,
        {body:JSON.stringify({text,model_id:"eleven_multilingual_v2"}),headers:{"content-type":"application/json"}})
      expect(response.status).toBe(200)
      return { type:response.headers.get("content-type"), cost:response.headers.get("character-cost"), data:Buffer.from(await response.arrayBuffer()) }
    }
    const mp3 = await speak("mp3_44100_128")
    expect(mp3).toMatchObject({type:"audio/mpeg",cost:String(text.length)})
    expect(mp3.data.subarray(0,3).toString()).toBe("ID3")
    const seconds = text.length * 0.06
    expect((await speak("pcm_16000")).data.length).toBe(Math.round(seconds * 16000) * 2)
    expect((await speak("ulaw_8000")).data.length).toBe(Math.round(seconds * 8000))
    expect((await speak("wav_24000")).data.subarray(0,4).toString()).toBe("RIFF")
    expect((await speak("opus_48000_64")).data.subarray(0,4).toString()).toBe("OggS")
    expect((await speak("mp3_44100_128","/stream")).data).toEqual(mp3.data)
    const timed = await api.post("/v1/text-to-speech/" + voice + "/with-timestamps",{text})
    expect(Buffer.from(timed.audio_base64,"base64")).toEqual(mp3.data)
    expect(timed.alignment.characters.join("")).toBe(text)
    expect(timed.alignment.character_end_times_seconds.at(-1)).toBeCloseTo(seconds,3)
    const streamed = await api.send("/v1/text-to-speech/" + voice + "/stream/with-timestamps",{body:JSON.stringify({text}),headers:{"content-type":"application/json"}})
    const lines = (await streamed.text()).trim().split("\n").map(line => JSON.parse(line))
    expect(lines.length).toBe(text.split(" ").length)
    expect(lines.map(line => line.alignment.characters.join("")).join("")).toBe(text)
    expect(Buffer.concat(lines.map(line => Buffer.from(line.audio_base64,"base64")))).toEqual(mp3.data)

    const tts = "/v1/text-to-speech/" + voice
    expect(await api.post(tts + "?output_format=mp3_1_1",{text},422)).toMatchObject({detail:[{loc:["query","output_format"],type:"enum"}]})
    expect(await api.post(tts,{model_id:"eleven_v3"},422)).toMatchObject({detail:[{loc:["body","text"],type:"missing"}]})
    expect(await api.post(tts,{text,voice_settings:{speed:2}},422)).toMatchObject({detail:[{loc:["body","voice_settings","speed"]}]})
    expect(await api.post(tts,{text,model_id:"eleven_unknown"},400)).toMatchObject({detail:{status:"model_not_found"}})
    expect(await api.post("/v1/text-to-speech/nobody",{text},404)).toMatchObject({detail:{status:"voice_not_found"}})
    expect(await api.post(tts,{text:"x".repeat(5001),model_id:"eleven_v3"},400)).toMatchObject({detail:{status:"max_character_limit_exceeded"}})

    const used = (await api.json("/v1/user/subscription",200)).character_count
    expect(used).toBe(text.length * 8)
    expect((await api.json("/v1/user/subscription",200,{ns:"other"})).character_count).toBe(0)
    expect((await api.json("/__control/state",200)).state.history).toHaveLength(8)
    await api.post("/__control/reset",{})
    expect((await api.json("/v1/user/subscription",200)).character_count).toBe(0)
  } finally { await server.stop() }
})

test("Runway and Kling jobs advance by polling, sign in their own ways, call back to loopback URLs and stay in their namespace", async () => {
  const server = await startProvider("video")
  const hook = await receiver()
  try {
    const runway = client(server.origin,{authorization:"Bearer sim-runway-api-key","x-runway-version":"2024-11-06"})
    const body = {model:"gen4_turbo",promptImage:"https://assets.example.com/frame.png",promptText:"A lighthouse at dusk",ratio:"1280:720",duration:5}
    expect(await client(server.origin,{"x-runway-version":"2024-11-06"}).post("/v1/image_to_video",body,401)).toMatchObject({error:expect.any(String)})
    expect(await client(server.origin,{authorization:"Bearer sim-runway-api-key"}).post("/v1/image_to_video",body,400)).toMatchObject({error:expect.stringContaining("X-Runway-Version")})
    expect(await runway.post("/v1/image_to_video",{...body,ratio:"1:1"},400)).toMatchObject({error:"Validation of body failed",issues:[{path:["ratio"]}]})
    expect(await runway.post("/v1/image_to_video",{...body,promptImage:"http://insecure.example.com/a.png"},400)).toMatchObject({issues:[{path:["promptImage"]}]})
    expect(await runway.post("/v1/image_to_video",{...body,model:"gen3a_turbo",ratio:"1280:768",duration:7},400)).toMatchObject({issues:[{path:["duration"]}]})
    const { id } = await runway.post("/v1/image_to_video",body)
    expect(id).toMatch(/^[0-9a-f-]{36}$/)
    expect(await runway.json("/v1/tasks/" + id,404,{ns:"other"})).toMatchObject({error:expect.any(String)})
    expect(await runway.json("/v1/tasks/" + id,200)).toMatchObject({id,status:"RUNNING",progress:0.5})
    const done = await runway.json("/v1/tasks/" + id,200)
    expect(done).toMatchObject({id,status:"SUCCEEDED",output:[expect.stringMatching(/\.mp4$/)]})
    const video = await client("",{}).bytes(done.output[0])
    expect(video.type).toBe("video/mp4")
    expect(video.data.subarray(4,8).toString()).toBe("ftyp")
    expect(video.data.includes(Buffer.from("avcC"))).toBe(true)
    const pending = (await runway.post("/v1/image_to_video",body)).id
    expect((await runway.send("/v1/tasks/" + pending,{method:"DELETE"})).status).toBe(204)
    expect(await runway.json("/v1/tasks/" + pending,200)).toMatchObject({status:"CANCELLED"})
    expect((await runway.send("/v1/tasks/" + pending,{method:"DELETE"})).status).toBe(204)
    await runway.json("/v1/tasks/" + pending,404)

    const jwt = (claims:Record<string,unknown>, secret = "sim-kling-secret-key") => {
      const encode = (part:object) => Buffer.from(JSON.stringify(part)).toString("base64url")
      const input = encode({alg:"HS256",typ:"JWT"}) + "." + encode(claims)
      return input + "." + createHmac("sha256",secret).update(input).digest("base64url")
    }
    const now = Math.floor(Date.now() / 1000)
    const good = jwt({iss:"sim-kling-access-key",exp:now + 1800,nbf:now - 5})
    const kling = client(server.origin,{authorization:"Bearer " + good})
    const prompt = {model_name:"kling-v1-6",prompt:"Paper boats drifting on a pond",duration:"5",aspect_ratio:"9:16",callback_url:hook.url,external_task_id:"order-7"}
    expect(await client(server.origin,{}).post("/v1/videos/text2video",prompt,401)).toMatchObject({code:1001})
    expect(await client(server.origin,{authorization:"Bearer " + jwt({iss:"sim-kling-access-key",exp:now - 10})}).post("/v1/videos/text2video",prompt,401)).toMatchObject({code:1004})
    expect(await client(server.origin,{authorization:"Bearer " + jwt({iss:"sim-kling-access-key",exp:now + 60},"wrong")}).post("/v1/videos/text2video",prompt,401)).toMatchObject({code:1000})
    expect(await client(server.origin,{authorization:"Bearer not.a.jwt"}).post("/v1/videos/text2video",prompt,401)).toMatchObject({code:1002})
    expect(await kling.post("/v1/videos/text2video",{...prompt,prompt:""},400)).toMatchObject({code:1201})
    expect(await kling.post("/v1/videos/text2video",{...prompt,callback_url:"https://hooks.example.com/kling"},400)).toMatchObject({code:1201,message:expect.stringContaining("loopback")})
    expect(await kling.post("/v1/videos/text2video",{...prompt,duration:"7"},400)).toMatchObject({code:1201})
    const created = await kling.post("/v1/videos/text2video",prompt)
    expect(created).toMatchObject({code:0,message:"SUCCEED",data:{task_status:"submitted",task_info:{external_task_id:"order-7"}}})
    expect(await kling.post("/v1/videos/text2video",prompt,400)).toMatchObject({code:1201})
    const task = created.data.task_id
    expect(await kling.json("/v1/videos/image2video/" + task,404)).toMatchObject({code:1203})
    expect(await kling.json("/v1/videos/text2video/order-7",200)).toMatchObject({data:{task_id:task,task_status:"processing"}})
    await hook.arrived(1)
    const finished = await kling.json("/v1/videos/text2video/" + task,200)
    await hook.arrived(2)
    expect(finished.data).toMatchObject({task_status:"succeed",task_result:{videos:[{url:expect.stringMatching(/\.mp4$/),duration:"5"}]}})
    expect(hook.calls.map(call => JSON.parse(call.body).task_status)).toEqual(["processing","succeed"])
    expect(JSON.parse(hook.calls[1]?.body ?? "{}")).toMatchObject({task_id:task,task_result:{videos:[{duration:"5"}]}})
    const portrait = await client("",{}).bytes(finished.data.task_result.videos[0].url)
    expect(portrait.data.subarray(4,8).toString()).toBe("ftyp")
    expect((await kling.json("/v1/videos/text2video?pageNum=1&pageSize=10",200)).data).toHaveLength(1)
    expect(await kling.post("/v1/videos/image2video",{model_name:"kling-v1"},400)).toMatchObject({code:1201})
    const failing = (await kling.post("/v1/videos/image2video",{model_name:"kling-v1",image:"https://assets.example.com/still.png"})).data.task_id
    expect(await kling.post("/__control/video",{id:failing,status:"failed",error:"Content review rejected the image"})).toMatchObject({status:"failed"})
    expect(await kling.json("/v1/videos/image2video/" + failing,200)).toMatchObject({data:{task_status:"failed",task_status_msg:"Content review rejected the image"}})
    expect((await kling.json("/v1/videos/text2video?pageNum=1&pageSize=10",200,{ns:"other"})).data).toEqual([])
    const silent = await receiver(false)
    try {
      const waiting = (await kling.post("/v1/videos/text2video",{...prompt,external_task_id:"order-8",callback_url:silent.url})).data.task_id
      expect(await kling.json("/v1/videos/text2video/" + waiting,200)).toMatchObject({data:{task_status:"processing"}})
      expect(await kling.post("/__control/video",{id:waiting,status:"succeeded"})).toMatchObject({status:"succeeded"})
      await silent.arrived(2)
      expect((await kling.json("/__control/state",200)).state.deliveries.filter((d:{url:string}) => d.url === silent.url))
        .toEqual([expect.objectContaining({event:"processing",status:null}),expect.objectContaining({event:"succeed",status:null})])
    } finally { await silent.close() }
    expect((await kling.json("/__control/state",200)).state.deliveries.filter((d:{url:string}) => d.url === hook.url).map((d:{status:number}) => d.status)).toEqual([204,204])
    await kling.post("/__control/reset",{})
    expect(await kling.json("/v1/videos/text2video/" + task,404)).toMatchObject({code:1203})
  } finally {
    await hook.close()
    await server.stop()
  }
})

test("HeyGen signs webhooks for finished avatar videos and Hedra renders uploaded assets", async () => {
  const server = await startProvider("video")
  const hook = await receiver()
  try {
    const heygen = client(server.origin,{"x-api-key":"sim-heygen-api-key"})
    expect(await client(server.origin,{"x-api-key":"wrong"}).json("/v2/avatars",401)).toMatchObject({data:null,error:{code:"unauthorized"}})
    const { data:{ avatars } } = await heygen.json("/v2/avatars",200)
    const { data:{ voices } } = await heygen.json("/v2/voices",200)
    expect(await heygen.post("/v1/webhook/endpoint.add",{url:"https://hooks.example.com/heygen"},400)).toMatchObject({error:{code:"invalid_parameter"}})
    const add = JSON.stringify({url:hook.url})
    expect(await forged(server.origin,"/v1/webhook/endpoint.add",{"x-api-key":"sim-heygen-api-key",origin:"https://evil.example"},add)).toBe(403)
    expect(await forged(server.origin,"/v1/webhook/endpoint.add",{"x-api-key":"sim-heygen-api-key",host:"evil.example"},add)).toBe(403)
    expect(await forged(server.origin,"/__control/video",{host:"evil.example"},JSON.stringify({id:"any"}))).toBe(403)
    expect((await heygen.json("/v1/webhook/endpoint.list",200)).data).toEqual([])
    const endpoint = (await heygen.post("/v1/webhook/endpoint.add",{url:hook.url,events:["avatar_video.success","avatar_video.fail"]})).data
    expect(endpoint).toMatchObject({endpoint_id:expect.any(String),url:hook.url,status:"enabled",secret:expect.any(String)})
    expect((await heygen.json("/v1/webhook/endpoint.list",200)).data).toHaveLength(1)
    const scene = (avatar_id:string, voice_id:string) => ({video_inputs:[{character:{type:"avatar",avatar_id,avatar_style:"normal"},
      voice:{type:"text",input_text:"Welcome to the quarterly update.",voice_id}}],dimension:{width:1280,height:720},callback_id:"cb-1"})
    expect(await heygen.post("/v2/video/generate",scene("nobody",voices[0].voice_id),400)).toMatchObject({error:{code:"avatar_not_found"}})
    expect(await heygen.post("/v2/video/generate",scene(avatars[0].avatar_id,"nobody"),400)).toMatchObject({error:{code:"voice_not_found"}})
    expect(await heygen.post("/v2/video/generate",{video_inputs:[]},400)).toMatchObject({error:{code:"invalid_parameter"}})
    const { data:{ video_id } } = await heygen.post("/v2/video/generate",scene(avatars[0].avatar_id,voices[0].voice_id))
    expect(await heygen.json("/v1/video_status.get",400)).toMatchObject({data:null})
    expect(await heygen.json("/v1/video_status.get?video_id=missing",404)).toMatchObject({data:null})
    expect(await heygen.post("/__control/video",{id:video_id,status:"succeeded"})).toMatchObject({status:"succeeded"})
    await hook.arrived(1)
    const [delivery] = hook.calls
    expect(delivery?.headers.signature).toBe(createHmac("sha256",endpoint.secret).update(delivery?.body ?? "").digest("hex"))
    expect(JSON.parse(delivery?.body ?? "{}")).toMatchObject({event_type:"avatar_video.success",event_data:{video_id,callback_id:"cb-1",url:expect.stringMatching(/\.mp4$/)}})
    const status = await heygen.json("/v1/video_status.get?video_id=" + video_id,200)
    expect(status).toMatchObject({code:100,data:{id:video_id,status:"completed",callback_id:"cb-1",video_url:expect.any(String),thumbnail_url:expect.any(String)}})
    expect((await client("",{}).bytes(status.data.thumbnail_url)).data.subarray(1,4).toString()).toBe("PNG")
    const failed = (await heygen.post("/v2/video/generate",scene(avatars[1].avatar_id,voices[1].voice_id))).data.video_id
    await heygen.post("/__control/video",{id:failed,status:"failed",error:"Avatar rendering failed"})
    await hook.arrived(2)
    expect(JSON.parse(hook.calls[1]?.body ?? "{}")).toMatchObject({event_type:"avatar_video.fail",event_data:{video_id:failed,msg:"Avatar rendering failed"}})
    expect((await heygen.send("/v1/webhook/endpoint.delete?endpoint_id=" + endpoint.endpoint_id,{method:"DELETE"})).status).toBe(200)
    const third = (await heygen.post("/v2/video/generate",scene(avatars[0].avatar_id,voices[0].voice_id))).data.video_id
    expect((await heygen.json("/v1/video_status.get?video_id=" + third,200)).data.status).toBe("processing")
    expect((await heygen.json("/v1/video_status.get?video_id=" + third,200)).data.status).toBe("completed")
    expect(hook.calls).toHaveLength(2)

    const hedra = client(server.origin,{"x-api-key":"sim-hedra-api-key"})
    const root = "/web-app/public"
    expect(await client(server.origin,{}).json(root + "/models",401)).toEqual({detail:"Not authenticated"})
    const [character] = await hedra.json(root + "/models",200)
    expect(await hedra.post(root + "/assets",{name:"portrait"},422)).toMatchObject({detail:[{loc:["body","type"]}]})
    const image = await hedra.post(root + "/assets",{name:"portrait",type:"image"})
    const audio = await hedra.post(root + "/assets",{name:"line",type:"audio"})
    const generation = {type:"video",ai_model_id:character.id,start_keyframe_id:image.id,audio_id:audio.id,
      generated_video_inputs:{text_prompt:"A friendly greeting",resolution:"720p",aspect_ratio:"9:16",duration_ms:4000}}
    expect(await hedra.post(root + "/generations",generation,404)).toEqual({detail:expect.stringContaining("not uploaded")})
    expect(await hedra.json(root + "/assets/" + image.id + "/upload",400,{body:form({file:part(Buffer.from("RIFF"),"a.wav","audio/wav")})}))
      .toEqual({detail:expect.stringContaining("image")})
    expect(await hedra.json(root + "/assets/" + audio.id + "/upload",400,{body:form({file:part(createPngFixture({width:8,height:8}),"line")})}))
      .toEqual({detail:expect.stringContaining("got image/png")})
    const uploaded = await hedra.json(root + "/assets/" + image.id + "/upload",200,{body:form({file:part(createPngFixture({width:8,height:8}),"face")})})
    expect(uploaded).toMatchObject({id:image.id,type:"image",asset:{url:expect.stringMatching(/\.png$/),mime_type:"image/png"}})
    expect(await hedra.json(root + "/assets/" + audio.id + "/upload",200,{body:form({file:part(createWavFixture({durationMs:300}),"line.wav")})}))
      .toMatchObject({type:"audio",asset:{mime_type:"audio/wav"}})
    expect(await hedra.post(root + "/generations",{...generation,generated_video_inputs:{}},422)).toMatchObject({detail:[{loc:["body","generated_video_inputs","text_prompt"]}]})
    expect(await hedra.post(root + "/generations",{...generation,generated_video_inputs:{...generation.generated_video_inputs,aspect_ratio:"4:3"}},400)).toEqual({detail:expect.any(String)})
    const started = await hedra.post(root + "/generations",generation)
    expect(started).toMatchObject({type:"video",status:"queued",progress:0,asset_id:expect.any(String)})
    expect(await hedra.json(root + "/generations/" + started.id + "/status",200)).toMatchObject({status:"processing",progress:0.5})
    const complete = await hedra.json(root + "/generations/" + started.id + "/status",200)
    expect(complete).toMatchObject({status:"complete",progress:1,url:expect.stringMatching(/\.mp4$/)})
    const [asset] = await hedra.json(root + "/assets?type=video&ids=" + started.asset_id,200)
    expect(asset).toMatchObject({id:started.asset_id,type:"video",asset:{url:complete.url}})
    expect((await client("",{}).bytes(complete.url)).data.subarray(4,8).toString()).toBe("ftyp")
    await hedra.json(root + "/generations/" + started.id + "/status",404,{ns:"other"})
    await hedra.json(root + "/generations/00000000-0000-4000-a000-000000000000/status",404)
  } finally {
    await hook.close()
    await server.stop()
  }
})

test("OpenAI images and audio return valid media, transcribe their own speech and refuse documented mistakes", {timeout:60000}, async () => {
  const server = await startProvider("openai")
  try {
    const api = client(server.origin,{authorization:"Bearer sk-test"})
    const error = (param:string | null) => ({error:{message:expect.any(String),type:"invalid_request_error",param}})
    const url = await api.post("/v1/images/generations",{prompt:"A lighthouse at dusk",size:"256x256",n:2})
    expect(url.data).toHaveLength(2)
    const png = await client("",{}).bytes(url.data[0].url)
    expect(png.type).toBe("image/png")
    expect([png.data.readUInt32BE(16),png.data.readUInt32BE(20)]).toEqual([256,256])
    expect(url.data[0].url).not.toBe(url.data[1].url)
    const dalle3 = await api.post("/v1/images/generations",{model:"dall-e-3",prompt:"A lighthouse",size:"1792x1024",response_format:"b64_json",quality:"hd",style:"natural"})
    expect(dalle3.data[0]).toMatchObject({revised_prompt:expect.any(String)})
    expect(Buffer.from(dalle3.data[0].b64_json,"base64").readUInt32BE(16)).toBe(1792)
    const webp = await api.post("/v1/images/generations",{model:"gpt-image-1",prompt:"A lighthouse",output_format:"webp",size:"1024x1536",quality:"low"})
    expect(webp).toMatchObject({output_format:"webp",size:"1024x1536",usage:{total_tokens:expect.any(Number)}})
    expect(Buffer.from(webp.data[0].b64_json,"base64").subarray(8,12).toString()).toBe("WEBP")
    const jpeg = await api.post("/v1/images/generations",{model:"gpt-image-1",prompt:"A lighthouse",output_format:"jpeg"})
    expect([...Buffer.from(jpeg.data[0].b64_json,"base64").subarray(0,2)]).toEqual([0xff,0xd8])
    expect(await api.post("/v1/images/generations",{model:"dall-e-2"},400)).toMatchObject(error("prompt"))
    expect(await api.post("/v1/images/generations",{model:"dall-e-3",prompt:"x",n:2},400)).toMatchObject(error("n"))
    expect(await api.post("/v1/images/generations",{prompt:"x",size:"999x999"},400)).toMatchObject(error("size"))
    expect(await api.post("/v1/images/generations",{model:"gpt-image-1",prompt:"x",response_format:"url"},400)).toMatchObject(error("response_format"))

    const square = createPngFixture({width:64,height:64})
    const edit = await api.json("/v1/images/edits",200,{body:form({image:part(square,"in.png","image/png"),prompt:"Add a moon",response_format:"b64_json",size:"256x256"})})
    expect(Buffer.from(edit.data[0].b64_json,"base64").readUInt32BE(16)).toBe(256)
    const wide = createPngFixture({width:64,height:32})
    expect(await api.json("/v1/images/edits",400,{body:form({image:part(wide,"in.png","image/png"),prompt:"Add a moon"})})).toMatchObject(error("image"))
    expect(await api.json("/v1/images/edits",400,{body:form({image:part(square,"in.png","image/png"),mask:part(wide,"m.png","image/png"),prompt:"Add a moon"})})).toMatchObject(error("mask"))
    expect(await api.json("/v1/images/edits",400,{body:form({prompt:"Add a moon"})})).toMatchObject(error("image"))
    const many = await api.json("/v1/images/edits",200,{body:form({model:"gpt-image-1",prompt:"Combine",
      "image[]":part(wide,"a.png","image/png"),image:part(square,"b.png","image/png")})})
    expect(Buffer.from(many.data[0].b64_json,"base64").subarray(1,4).toString()).toBe("PNG")

    const input = "Meet me at the lighthouse at noon."
    const speech = async (format:string, extra:object = {}) => {
      const response = await api.send("/v1/audio/speech",{body:JSON.stringify({model:"tts-1",voice:"alloy",input,response_format:format,...extra}),headers:{"content-type":"application/json"}})
      expect(response.status,format).toBe(200)
      return Buffer.from(await response.arrayBuffer())
    }
    const signatures: Record<string,string> = {mp3:"ID3",wav:"RIFF",opus:"OggS",flac:"fLaC",aac:"ID3"}
    for (const [format,magic] of Object.entries(signatures)) expect((await speech(format)).subarray(0,magic.length).toString(),format).toBe(magic)
    expect((await speech("pcm")).length).toBe(Math.round(input.length * 0.06 * 24000) * 2)
    expect((await speech("pcm",{speed:2})).length).toBe(Math.round(input.length * 0.03 * 24000) * 2)
    expect(await api.post("/v1/audio/speech",{model:"tts-1",voice:"bob",input},400)).toMatchObject({error:{param:"voice",code:"invalid_value"}})
    expect(await api.post("/v1/audio/speech",{model:"tts-1",voice:"alloy",input:"x".repeat(4097)},400)).toMatchObject({error:{param:"input",code:"string_above_max_length"}})
    expect(await api.post("/v1/audio/speech",{model:"tts-1",voice:"alloy",input,speed:5},400)).toMatchObject(error("speed"))
    expect(await api.post("/v1/audio/speech",{model:"tts-1",voice:"alloy",input,stream_format:"sse"},400)).toMatchObject(error("stream_format"))
    const sse = await api.send("/v1/audio/speech",{body:JSON.stringify({model:"gpt-4o-mini-tts",voice:"coral",input,stream_format:"sse",instructions:"Speak warmly"}),headers:{"content-type":"application/json"}})
    const events = (await sse.text()).split("\n").filter(line => line.startsWith("data: ")).map(line => JSON.parse(line.slice(6)))
    expect(events.at(-1)).toMatchObject({type:"speech.audio.done",usage:{total_tokens:expect.any(Number)}})
    expect(Buffer.concat(events.slice(0,-1).map(e => Buffer.from(e.audio,"base64"))).subarray(0,3).toString()).toBe("ID3")

    const transcribe = (file:Buffer, name:string, fields:Record<string,string> = {}, path = "/v1/audio/transcriptions") =>
      api.send(path,{body:form({file:part(file,name),model:"whisper-1",...fields})})
    const wav = await speech("wav")
    expect(await (await transcribe(wav,"clip.wav")).json()).toMatchObject({text:input,usage:{type:"duration"}})
    expect(await (await transcribe(await speech("mp3"),"clip.mp3",{response_format:"text"})).text()).toBe(input + "\n")
    expect(await (await transcribe(await speech("flac"),"clip.flac",{model:"gpt-4o-transcribe"})).json()).toMatchObject({text:input,usage:{type:"tokens"}})
    expect(await (await transcribe(await speech("opus"),"clip.ogg",{model:"gpt-4o-mini-transcribe"})).json()).toMatchObject({text:input})
    const verbose = await (await transcribe(wav,"clip.wav",{response_format:"verbose_json","timestamp_granularities[]":"word"})).json()
    expect(verbose).toMatchObject({task:"transcribe",language:"english",text:input,duration:Math.round(input.length * 0.06 * 1000) / 1000})
    expect(verbose.words.map((w:{word:string}) => w.word).join(" ")).toBe(input)
    expect(verbose).not.toHaveProperty("segments")
    expect(await (await transcribe(wav,"clip.wav",{response_format:"srt"})).text()).toMatch(/^1\n00:00:00,000 --> 00:00:02,040\nMeet me/)
    expect(await (await transcribe(wav,"clip.wav",{response_format:"vtt"})).text()).toMatch(/^WEBVTT\n\n00:00:00\.000 --> 00:00:02\.040\n/)
    const tagged = createWavFixture({durationMs:400,transcriptTag:"Turn up the volume."})
    expect(await (await transcribe(tagged,"tag.wav")).json()).toMatchObject({text:"Turn up the volume."})
    const refused = async (response:Response, param:string | null) => {
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject(error(param))
    }
    await refused(await transcribe(wav,"clip.txt"),"file")
    await refused(await transcribe(wav,"clip.wav",{model:"gpt-4o-transcribe",response_format:"srt"}),"response_format")
    await refused(await transcribe(wav,"clip.wav",{"timestamp_granularities[]":"word"}),"timestamp_granularities")
    await refused(await api.send("/v1/audio/transcriptions",{body:form({model:"whisper-1"})}),"file")
    await refused(await transcribe(wav,"clip.wav",{model:"gpt-4o-transcribe"},"/v1/audio/translations"),"model")
    const translated = await (await transcribe(wav,"clip.wav",{response_format:"verbose_json"},"/v1/audio/translations")).json()
    expect(translated).toMatchObject({task:"translate",language:"english",text:input,segments:[{start:0}]})

    const long = "The tide comes in twice a day along the northern shore. ".repeat(20).trim()
    const longWav = Buffer.from(await (await api.send("/v1/audio/speech",{body:JSON.stringify({model:"tts-1",voice:"alloy",input:long,response_format:"wav"}),headers:{"content-type":"application/json"}})).arrayBuffer())
    expect(longWav.length).toBeGreaterThan(2 * 1024 * 1024)
    expect(await (await transcribe(longWav,"long.wav")).json()).toMatchObject({text:long})
    const pcm = await speech("pcm")
    expect((await api.json("/__control/state",200)).state.spoken[createHash("sha256").update(pcm).digest("hex")]).toBe(input)
    await api.json("/v1/models",200,{ns:"other"})
    expect((await api.json("/__control/state",200,{ns:"other"})).state.spoken).toEqual({})
    await api.post("/__control/reset",{})
    expect((await api.json("/__control/state",200)).state.spoken).toEqual({})
  } finally { await server.stop() }
})

test("Google Drive, People and Meet follow the v3, v1 and v2 wire formats with scoped OAuth tokens and per-namespace state", async () => {
  const server = await startProvider("google")
  try {
    const api = client(server.origin,{authorization:"Bearer ya29.emu-default-token"})
    const failDrive = async (path:string, status:number, reason:string, init:Init = {}) =>
      expect(await api.json(path,status,init)).toMatchObject({error:{code:status,errors:[{domain:"global",reason}]}})
    const list = await api.json("/drive/v3/files",200)
    expect(list).toMatchObject({kind:"drive#fileList",incompleteSearch:false})
    expect(Object.keys(list.files[0]).sort()).toEqual(["id","kind","mimeType","name"])
    const names = async (q:string, extra = "") => (await api.json("/drive/v3/files?q=" + encodeURIComponent(q) + extra,200)).files.map((f:{name:string}) => f.name)
    expect(await names("name contains 'meeting'")).toEqual(["meeting-notes.txt"])
    expect(await names("name contains 'notes'")).toEqual(["meeting-notes.txt"])
    expect(await names("name contains 'eting'")).toEqual([])
    expect(await names("trashed = true")).toEqual(["old-draft.txt"])
    expect(await names("'root' in parents and trashed = false","&orderBy=name")).toEqual(["meeting-notes.txt","Projects"])
    expect(await names("mimeType = 'application/vnd.google-apps.folder'")).toEqual(["Projects"])
    expect(await names("not trashed = true and (starred = true or name = 'Budget 2026')","&orderBy=name desc")).toEqual(["Quarterly plan","Budget 2026"])
    expect(await names("fullText contains 'hiring'")).toEqual(["meeting-notes.txt"])
    await failDrive("/drive/v3/files?q=" + encodeURIComponent("name contains"),400,"invalid")
    await failDrive("/drive/v3/files?orderBy=size",400,"invalid")
    await failDrive("/drive/v3/files?fields=files(bogus)",400,"invalidParameter")
    await failDrive("/drive/v3/files?pageSize=1001",400,"invalid")
    const page = await api.json("/drive/v3/files?pageSize=2&fields=nextPageToken,files(id,name,parents)",200)
    expect(page.files).toHaveLength(2)
    expect(Object.keys(page.files[0]).sort()).toEqual(["id","name","parents"])
    const quickstart = await api.json("/drive/v3/files?pageSize=10&fields=" + encodeURIComponent("nextPageToken, files(id, name)"),200)
    expect(Object.keys(quickstart.files[0]).sort()).toEqual(["id","name"])
    const rest = await api.json("/drive/v3/files?pageSize=10&pageToken=" + page.nextPageToken,200)
    expect(rest.files).toHaveLength(3)
    expect(rest).not.toHaveProperty("nextPageToken")
    const notes = (await api.json("/drive/v3/files?q=" + encodeURIComponent("name = 'meeting-notes.txt'"),200)).files[0].id
    expect(await api.json("/drive/v3/files/" + notes + "?fields=*",200)).toMatchObject({id:notes,size:"54",md5Checksum:expect.stringMatching(/^[0-9a-f]{32}$/),owners:[{emailAddress:"riley@example.test",me:true}]})
    expect((await api.bytes("/drive/v3/files/" + notes + "?alt=media")).data.toString()).toContain("hiring plan")
    const doc = (await api.json("/drive/v3/files?q=" + encodeURIComponent("name = 'Quarterly plan'"),200)).files[0].id
    await failDrive("/drive/v3/files/" + doc + "?alt=media",403,"fileNotDownloadable")
    await failDrive("/drive/v3/files/missing",404,"notFound")

    const post = (path:string, data:unknown, status = 200) => api.post(path,data,status)
    const folder = await post("/drive/v3/files?fields=id,name,mimeType,parents",{name:"Uploads",mimeType:"application/vnd.google-apps.folder"})
    expect(folder).toMatchObject({name:"Uploads",mimeType:"application/vnd.google-apps.folder",parents:[expect.any(String)]})
    await failDrive("/drive/v3/files",404,"notFound",{body:JSON.stringify({name:"Lost",parents:["nowhere"]}),headers:{"content-type":"application/json"}})
    const boundary = "emu-boundary"
    const multipart = "--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" + JSON.stringify({name:"report.csv",parents:[folder.id]}) +
      "\r\n--" + boundary + "\r\nContent-Type: text/csv\r\n\r\nregion,total\nnorth,12\n\r\n--" + boundary + "--"
    const report = await api.json("/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,size,parents,md5Checksum",200,
      {body:multipart,headers:{"content-type":"multipart/related; boundary=" + boundary}})
    expect(report).toMatchObject({name:"report.csv",mimeType:"text/csv",size:"22",parents:[folder.id],md5Checksum:createHash("md5").update("region,total\nnorth,12\n").digest("hex")})
    const lf = "\n--" + boundary + "\nContent-Type: application/json\nMIME-Version: 1.0\n\n" + JSON.stringify({name:"lf.txt"}) +
      "\n--" + boundary + "\nContent-Type: text/plain\nMIME-Version: 1.0\nContent-Transfer-Encoding: binary\n\nline one\nline two\n--" + boundary + "--\n"
    expect(await api.json("/upload/drive/v3/files?uploadType=multipart&fields=name,mimeType,size",200,{body:lf,headers:{"content-type":'multipart/related; boundary="' + boundary + '"'}}))
      .toEqual({name:"lf.txt",mimeType:"text/plain",size:"17"})
    const large = Buffer.alloc(3 * 1024 * 1024,7)
    expect(await api.json("/upload/drive/v3/files?uploadType=media&fields=size",200,{body:large,headers:{"content-type":"application/octet-stream"}})).toEqual({size:String(large.length)})
    const raw = await api.json("/upload/drive/v3/files?uploadType=media",200,{body:Buffer.from([1,2,3]),headers:{"content-type":"application/octet-stream"}})
    expect(raw).toMatchObject({name:"Untitled",mimeType:"application/octet-stream"})
    const start = await api.send("/upload/drive/v3/files?uploadType=resumable&fields=id,name,size",{body:JSON.stringify({name:"big.bin",parents:[folder.id]}),
      headers:{"content-type":"application/json","x-upload-content-type":"application/zip","x-upload-content-length":"10"}})
    expect(start.status).toBe(200)
    const session = start.headers.get("location") ?? ""
    expect(session).toMatch(/upload_id=/)
    const chunk = await fetch(session,{method:"PUT",body:Buffer.from("01234"),headers:{"content-range":"bytes 0-4/10"},redirect:"manual"})
    expect([chunk.status,chunk.headers.get("range")]).toEqual([308,"bytes=0-4"])
    const finish = await fetch(session,{method:"PUT",body:Buffer.from("56789"),headers:{"content-range":"bytes 5-9/10"},redirect:"error"})
    expect(await finish.json()).toMatchObject({name:"big.bin",size:"10"})
    expect((await fetch(session,{method:"PUT",body:"x",redirect:"error"})).status).toBe(404)
    const big = (await api.json("/drive/v3/files?q=" + encodeURIComponent("'" + folder.id + "' in parents") + "&orderBy=name&fields=files(name,mimeType)",200)).files
    expect(big).toEqual([{name:"big.bin",mimeType:"application/zip"},{name:"report.csv",mimeType:"text/csv"}])

    const patch = (path:string, data:unknown, status = 200) => api.json(path,status,{method:"PATCH",body:JSON.stringify(data),headers:{"content-type":"application/json"}})
    expect(await patch("/drive/v3/files/" + raw.id + "?addParents=" + folder.id + "&removeParents=root&fields=name,parents,properties,version",
      {name:"bytes.bin",properties:{stage:"draft"}})).toEqual({name:"bytes.bin",parents:[folder.id],properties:{stage:"draft"},version:"2"})
    expect(await patch("/drive/v3/files/" + raw.id,{parents:["root"]},403)).toMatchObject({error:{errors:[{reason:"fieldNotWritable"}]}})
    expect(await patch("/drive/v3/files/" + folder.id + "?addParents=" + folder.id + "&removeParents=root",{},400)).toMatchObject({error:{errors:[{reason:"invalidParent"}]}})
    expect(await api.json("/upload/drive/v3/files/" + report.id + "?uploadType=media&fields=size",200,{method:"PATCH",body:"region,total\n",headers:{"content-type":"text/csv"}})).toEqual({size:"13"})

    const share = (data:object, query = "", status = 200) => post("/drive/v3/files/" + report.id + "/permissions" + query,data,status)
    expect(await share({role:"writer",type:"user",emailAddress:"Jordan.Alvarez@example.test"},"?sendNotificationEmail=false")).toEqual({kind:"drive#permission",id:expect.stringMatching(/^\d{20}$/),type:"user",role:"writer"})
    expect(await share({role:"reader",type:"anyone"})).toMatchObject({id:"anyoneWithLink",allowFileDiscovery:false})
    expect(await share({role:"reader",type:"user"},"",400)).toMatchObject({error:{errors:[{reason:"required"}]}})
    expect(await share({role:"boss",type:"user",emailAddress:"a@example.test"},"",400)).toMatchObject({error:{errors:[{reason:"invalid"}]}})
    expect(await share({role:"owner",type:"user",emailAddress:"a@example.test"},"",403)).toMatchObject({error:{errors:[{reason:"forbidden"}]}})
    expect((await api.json("/drive/v3/files/" + report.id + "/permissions",200)).permissions.map((p:{role:string}) => p.role)).toEqual(["owner","writer","reader"])
    expect(await api.json("/drive/v3/files?q=" + encodeURIComponent("'jordan.alvarez@example.test' in writers") + "&fields=files(name,shared)",200)).toEqual({files:[{name:"report.csv",shared:true}]})
    expect((await api.send("/drive/v3/files/" + folder.id,{method:"DELETE"})).status).toBe(204)
    await failDrive("/drive/v3/files/" + report.id,404,"notFound")
    expect((await api.json("/drive/v3/files?q=" + encodeURIComponent("name = 'Projects'"),200,{ns:"other"})).files).toHaveLength(1)
    expect((await api.json("/drive/v3/files?q=" + encodeURIComponent("name = 'bytes.bin'"),200,{ns:"other"})).files).toHaveLength(0)

    const failRpc = async (path:string, status:number, code:string, init:Init = {}) =>
      expect(await api.json(path,status,init)).toMatchObject({error:{code:status,status:code}})
    await failRpc("/v1/people:searchContacts?query=pri",400,"INVALID_ARGUMENT")
    await failRpc("/v1/people:searchContacts?query=pri&readMask=names,shoeSize",400,"INVALID_ARGUMENT")
    expect(await api.json("/v1/people:searchContacts?query=&readMask=names",200)).toEqual({})
    const found = await api.json("/v1/people:searchContacts?query=pri&readMask=names,emailAddresses",200)
    expect(found.results).toEqual([{person:expect.objectContaining({resourceName:"people/c1002",names:[expect.objectContaining({displayName:"Priya Raman"})],
      emailAddresses:[expect.objectContaining({value:"priya@example.test"}),expect.objectContaining({value:"p.raman@example.com"})]})}])
    expect(found.results[0].person).not.toHaveProperty("phoneNumbers")
    expect((await api.json("/v1/people:searchContacts?query=northwind&readMask=organizations",200)).results).toHaveLength(2)
    const connections = await api.json("/v1/people/me/connections?personFields=names,phoneNumbers&pageSize=2&sortOrder=FIRST_NAME_ASCENDING",200)
    expect(connections).toMatchObject({totalPeople:5,totalItems:5,nextPageToken:expect.any(String)})
    expect(connections.connections.map((p:{names:{givenName:string}[]}) => p.names[0]?.givenName)).toEqual(["Elena","Jordan"])
    await failRpc("/v1/people/me/connections",400,"INVALID_ARGUMENT")
    await failRpc("/v1/people/me/connections?personFields=names&sortOrder=RANDOM",400,"INVALID_ARGUMENT")
    expect((await api.json("/v1/otherContacts:search?query=jordan&readMask=emailAddresses",200)).results).toEqual([{person:expect.objectContaining({resourceName:"otherContacts/c2003"})}])
    await failRpc("/v1/otherContacts:search?query=jordan&readMask=organizations",400,"INVALID_ARGUMENT")
    expect(await api.json("/v1/people/c1001?personFields=organizations",200)).toMatchObject({organizations:[{name:"Northwind Labs",title:"Product lead"}]})
    await failRpc("/v1/people/c9999?personFields=names",404,"NOT_FOUND")

    const space = await post("/v2/spaces",{config:{accessType:"OPEN"}})
    expect(space).toMatchObject({name:expect.stringMatching(/^spaces\/[\w-]+$/),meetingCode:expect.stringMatching(/^[a-z]{3}-[a-z]{4}-[a-z]{3}$/),config:{accessType:"OPEN",entryPointAccess:"ALL"}})
    expect(space.meetingUri).toBe("https://meet.google.com/" + space.meetingCode)
    expect(await api.json("/v2/" + space.name,200)).toEqual(space)
    expect(await api.json("/v2/spaces/" + space.meetingCode,200)).toEqual(space)
    await failRpc("/v2/spaces",400,"INVALID_ARGUMENT",{body:JSON.stringify({config:{accessType:"PUBLIC"}}),headers:{"content-type":"application/json"}})
    await failRpc("/v2/spaces/unknown",404,"NOT_FOUND")
    await failRpc("/v2/" + space.name + ":endActiveConference",400,"FAILED_PRECONDITION",{method:"POST"})
    expect(await api.json("/v2/" + space.name + "?updateMask=config.accessType",200,{method:"PATCH",body:JSON.stringify({config:{accessType:"RESTRICTED",entryPointAccess:"CREATOR_APP_ONLY"}}),headers:{"content-type":"application/json"}}))
      .toMatchObject({config:{accessType:"RESTRICTED",entryPointAccess:"ALL"}})
    const live = await post("/__control/meet/conference",{space:space.name})
    expect((await api.json("/v2/" + space.name,200)).activeConference).toEqual({conferenceRecord:live.conferenceRecord})
    expect(await post("/v2/" + space.name + ":endActiveConference",{})).toEqual({})
    const records = await api.json("/v2/conferenceRecords",200)
    expect(records.conferenceRecords.map((r:{space:string}) => r.space)).toEqual([space.name,"spaces/emuTeamRoom01"])
    expect(records.conferenceRecords[0]).toMatchObject({name:live.conferenceRecord,endTime:expect.any(String)})
    const filtered = await api.json("/v2/conferenceRecords?filter=" + encodeURIComponent('space.meeting_code = "abc-mnop-xyz"'),200)
    expect(filtered.conferenceRecords.map((r:{name:string}) => r.name)).toEqual(["conferenceRecords/rec_emu_weekly_sync"])
    expect((await api.json("/v2/conferenceRecords?pageSize=1",200)).nextPageToken).toEqual(expect.any(String))
    await failRpc("/v2/conferenceRecords?filter=" + encodeURIComponent("space = anything"),400,"INVALID_ARGUMENT")
    expect(await api.json("/v2/" + live.conferenceRecord,200)).toMatchObject({space:space.name})
    expect((await api.json("/v2/conferenceRecords",200,{ns:"other"})).conferenceRecords).toHaveLength(1)

    const form = (path:string, data:Record<string,string>) => fetch(server.origin + path,{method:"POST",redirect:"manual",body:new URLSearchParams(data),
      headers:{"content-type":"application/x-www-form-urlencoded","x-vibestack-namespace":"desk"}})
    const authorize = await fetch(server.origin + "/o/oauth2/v2/auth?" + new URLSearchParams({client_id:"local-app",redirect_uri:"http://127.0.0.1:9/cb",response_type:"code",
      scope:"openid https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/contacts.readonly",login_hint:"riley@example.test"}),{redirect:"manual",headers:{"x-vibestack-namespace":"desk"}})
    const code = new URL(authorize.headers.get("location") ?? "").searchParams.get("code") ?? ""
    const { access_token } = await (await form("/token",{grant_type:"authorization_code",code,client_id:"local-app"})).json()
    const scoped = client(server.origin,{authorization:"Bearer " + access_token})
    expect((await scoped.json("/drive/v3/files?q=" + encodeURIComponent("name = 'Projects'"),200)).files).toHaveLength(1)
    expect(await scoped.post("/drive/v3/files",{name:"denied"},403)).toMatchObject({error:{code:403,status:"PERMISSION_DENIED",errors:[{reason:"insufficientPermissions"}]}})
    expect(await scoped.json("/v1/otherContacts:search?query=dana&readMask=names",403)).toMatchObject({error:{status:"PERMISSION_DENIED",details:[{reason:"ACCESS_TOKEN_SCOPE_INSUFFICIENT"}]}})
    expect((await scoped.json("/v1/people:searchContacts?query=sam&readMask=names",200)).results).toHaveLength(1)
    await scoped.json("/v2/conferenceRecords",403)
    expect(await client(server.origin,{}).json("/drive/v3/files",401)).toMatchObject({error:{status:"UNAUTHENTICATED"}})

    await api.post("/__control/reset",{})
    expect(await names("name = 'bytes.bin'")).toEqual([])
    expect((await api.json("/v2/conferenceRecords",200)).conferenceRecords).toHaveLength(1)
  } finally { await server.stop() }
})
