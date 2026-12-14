// spec/index.md, "Story: Enter a simulation"
import { spawn } from "node:child_process"
import { createHmac } from "node:crypto"
import { once } from "node:events"
import { createServer, request } from "node:http"
import { createInterface } from "node:readline"
import { test, expect } from "vitest"
import { startProvider } from "../emulators/providers.ts"

type Json = ReturnType<typeof JSON.parse>

const foreignHost = (origin: string, path: string) => new Promise<number>((resolve, reject) => {
  const url = new URL(origin)
  const req = request({ host:url.hostname, port:url.port, path, headers:{ host:"emulator.example.com" } }, res => {
    res.resume()
    resolve(res.statusCode ?? 0)
  })
  req.on("error", reject)
  req.end()
})

function client(origin: string) {
  return async (path: string, { method, body, ns = "clinic-a", headers = {} }: { method?: string, body?: unknown, ns?: string, headers?: Record<string,string> } = {}) => {
    const form = body instanceof URLSearchParams
    const response = await fetch(origin + path, {
      method:method ?? (body === undefined ? "GET" : "POST"), redirect:"error",
      headers:{ "x-vibestack-namespace":ns, ...(body === undefined || form ? {} : { "content-type":"application/json" }), ...headers },
      ...(body === undefined ? {} : { body:form ? body : JSON.stringify(body) })
    })
    const text = await response.text()
    return { status:response.status, headers:response.headers, json:(text ? JSON.parse(text) : undefined) as Json }
  }
}

test("Uber Health issues client-credential tokens, prices, books, advances, cancels and signs trip webhooks", async () => {
  const provider = await startProvider("uber-health")
  const hooks: { body:string, signature:string, environment:string }[] = []
  const sink = createServer((req,res) => {
    let body = ""
    req.on("data",chunk => { body += String(chunk) })
    req.on("end",() => {
      hooks.push({ body, signature:String(req.headers["x-uber-signature"]), environment:String(req.headers["x-environment"]) })
      res.writeHead(200).end()
    })
  })
  sink.listen(0,"127.0.0.1")
  await once(sink,"listening")
  const address = sink.address()
  const hookUrl = "http://127.0.0.1:" + String(typeof address === "object" && address ? address.port : 0) + "/uber/webhooks"
  try {
    const call = client(provider.origin)
    const creds = { client_id:"sim-uber-health-client-id", client_secret:"sim-uber-health-client-secret", grant_type:"client_credentials", scope:"health" }
    const tokenFor = (fields: Record<string,string>, ns?: string) => call("/oauth/v2/token",{ body:new URLSearchParams(fields), ns })
    expect(await tokenFor({ ...creds, client_secret:"real-looking-secret" })).toMatchObject({ status:401, json:{ error:"invalid_client" } })
    expect(await tokenFor({ ...creds, grant_type:"password" })).toMatchObject({ status:400, json:{ error:"unsupported_grant_type" } })
    expect(await tokenFor({ ...creds, scope:"profile" })).toMatchObject({ status:400, json:{ error:"invalid_scope" } })
    const issued = await tokenFor(creds)
    expect(issued).toMatchObject({ status:200, json:{ token_type:"Bearer", scope:"health", expires_in:2592000 } })
    const token: string = issued.json.access_token
    expect(JSON.stringify(provider.getState("clinic-a"))).not.toContain(token)
    const auth = { authorization:"Bearer " + token }
    const api = (path: string, init: { method?: string, body?: unknown, ns?: string, headers?: Record<string,string> } = {}) =>
      call(path,{ ...init, headers:{ ...auth, ...init.headers } })

    const query = "?pickup_latitude=37.7749&pickup_longitude=-122.4194&dropoff_latitude=37.7936&dropoff_longitude=-122.3965"
    expect(await call("/v1/health/trips/estimates" + query)).toMatchObject({ status:401, json:{ code:"unauthorized", message:"No authentication provided." } })
    expect(await call("/v1/health/trips/estimates" + query,{ headers:{ authorization:"Bearer forged" } })).toMatchObject({ status:401, json:{ code:"unauthorized" } })
    expect((await api("/v1/health/trips/estimates" + query,{ ns:"clinic-b" })).status).toBe(401)
    expect((await call("/v1/health/trips/estimates" + query,{ headers:{ authorization:"Bearer sim-uber-health-access-token" } })).status).toBe(200)
    expect(await api("/v1/health/trips/estimates?pickup_latitude=91&pickup_longitude=-122.4&dropoff_latitude=37.79&dropoff_longitude=-122.39"))
      .toMatchObject({ status:400, json:{ code:"validation_failed", fields:{ "pickup.latitude":"Must be between -90.0 and 90.0" } } })
    expect(await api("/v1/health/trips/estimates?pickup_latitude=37.77&pickup_longitude=-122.41&dropoff_latitude=40.71&dropoff_longitude=-74"))
      .toMatchObject({ status:422, json:{ code:"distance_exceeded" } })
    const estimate = await api("/v1/health/trips/estimates" + query)
    expect(estimate).toMatchObject({ status:200, json:{ etas_unavailable:false, fares_unavailable:false } })
    expect(estimate.json.product_estimates.map((e: Json) => e.product.display_name)).toEqual(["UberX","UberXL","WAV","Assist"])
    const wav = estimate.json.product_estimates.find((e: Json) => e.product.display_name === "WAV")
    expect(wav.estimate_info).toMatchObject({ pickup_estimate:12, fare:{ currency_code:"USD", fare_id:expect.any(String) }, trip:{ distance_unit:"mile" } })

    const ride = {
      guest:{ first_name:"Avery", last_name:"Quill", phone_number:"+15555550123" },
      pickup:{ latitude:37.7749, longitude:-122.4194, address:"100 Example Street" },
      dropoff:{ latitude:37.7936, longitude:-122.3965, address:"200 Sample Avenue" },
      product_id:wav.product.product_id, fare_id:wav.estimate_info.fare.fare_id, note_for_driver:"Rider uses a wheelchair"
    }
    expect(await api("/v1/health/trips",{ body:{ ...ride, guest:{ first_name:"Avery" } } }))
      .toMatchObject({ status:400, json:{ code:"validation_failed", fields:{ "guest.phone_number":"Must be a valid E.164 phone number" } } })
    expect(await api("/v1/health/trips",{ body:{ ...ride, product_id:"00000000-0000-0000-0000-000000000000" } }))
      .toMatchObject({ status:400, json:{ fields:{ product_id:"Unknown product" } } })
    expect(await call("/__control/webhook",{ body:{ url:"https://hooks.example.com/uber" } })).toMatchObject({ status:400, json:{ error:"loopback_callback_required" } })
    expect(await call("/__control/webhook",{ body:{ url:hookUrl } })).toMatchObject({ status:200, json:{ url:hookUrl } })
    const created = await api("/v1/health/trips",{ body:ride, headers:{ "idempotency-key":"ride-1" } })
    expect(created).toMatchObject({ status:200, json:{ status:"processing", product:{ display_name:"WAV" }, driver:null,
      fare:{ fare_id:ride.fare_id, display:wav.estimate_info.fare.display }, guest:{ first_name:"Avery", phone_number:"+15555550123" } } })
    const id: string = created.json.request_id
    expect((await api("/v1/health/trips",{ body:ride, headers:{ "idempotency-key":"ride-1" } })).json.request_id).toBe(id)
    expect(await api("/v1/health/trips",{ body:{ ...ride, note_for_driver:"Changed" }, headers:{ "idempotency-key":"ride-1" } })).toMatchObject({ status:409, json:{ code:"conflict" } })
    expect(await api("/v1/health/trips",{ body:ride })).toMatchObject({ status:400, json:{ fields:{ fare_id:"Unknown fare for this product" } } })

    const accepted = await call("/__control/advance",{ body:{ request_id:id } })
    expect(accepted).toMatchObject({ status:200, json:{ status:"accepted", driver:{ name:expect.any(String) }, vehicle:{ license_plate:expect.any(String) }, pickup:{ eta:6 } } })
    expect(hooks).toHaveLength(1)
    const [first] = hooks
    expect(first?.signature).toBe(createHmac("sha256","sim-uber-health-client-secret").update(first?.body ?? "").digest("hex"))
    expect(first?.environment).toBe("sandbox")
    expect(JSON.parse(first?.body ?? "{}")).toMatchObject({ event_type:"requests.status_changed", meta:{ resource_id:id, status:"accepted" },
      resource_href:provider.origin + "/v1/health/trips/" + id })
    expect(await call("/__control/polling",{ body:{ advance:"yes" } })).toMatchObject({ status:400 })
    expect((await call("/__control/polling",{ body:{ advance:true } })).status).toBe(200)
    expect((await api("/v1/health/trips/" + id)).json).toMatchObject({ status:"arriving", pickup:{ eta:1 } })
    expect((await api("/v1/health/trips/" + id)).json).toMatchObject({ status:"in_progress", dropoff:{ eta:expect.any(Number) } })
    expect(await api("/v1/health/trips/" + id + "/cancel",{ method:"POST" })).toMatchObject({ status:409, json:{ code:"trip_cannot_be_canceled" } })
    expect((await api("/v1/health/trips/" + id)).json.status).toBe("completed")
    expect((await api("/v1/health/trips/" + id)).json.status).toBe("completed")
    expect(await call("/__control/advance",{ body:{ request_id:id } })).toMatchObject({ status:409, json:{ error:"trip_already_terminal" } })
    expect(hooks.map(hook => JSON.parse(hook.body).meta.status)).toEqual(["accepted","arriving","in_progress","completed"])
    await call("/__control/polling",{ body:{ advance:false } })

    const later = Date.now() + 3600_000
    const uberX = estimate.json.product_estimates[0].product.product_id
    const plain = { ...ride, product_id:uberX, fare_id:undefined }
    expect(await api("/v1/health/trips",{ body:{ ...plain, scheduling:{ pickup_time:Date.now() } } }))
      .toMatchObject({ status:400, json:{ fields:{ "scheduling.pickup_time":"Must be at least 15 minutes in the future" } } })
    const scheduled = await api("/v1/health/trips",{ body:{ ...plain, scheduling:{ pickup_time:later } } })
    expect(scheduled.json).toMatchObject({ status:"scheduled", scheduling:{ pickup_time:later } })
    expect(await call("/__control/advance",{ body:{ request_id:scheduled.json.request_id, status:"completed" } })).toMatchObject({ status:409, json:{ error:"invalid_status_transition" } })
    expect(await api("/v1/health/trips/" + scheduled.json.request_id + "/cancel",{ method:"POST" })).toMatchObject({ status:200, json:{ status:"rider_canceled" } })
    const removable = await api("/v1/health/trips",{ body:plain })
    expect((await api("/v1/health/trips/" + removable.json.request_id,{ method:"DELETE" })).status).toBe(204)
    expect((await api("/v1/health/trips/" + removable.json.request_id)).json.status).toBe("rider_canceled")
    expect(await call("/__control/advance",{ body:{ request_id:removable.json.request_id, status:"no_drivers_available" } })).toMatchObject({ status:409 })
    const stranded = await api("/v1/health/trips",{ body:plain })
    expect((await call("/__control/advance",{ body:{ request_id:stranded.json.request_id, status:"no_drivers_available" } })).json).toMatchObject({ status:"no_drivers_available", driver:null })
    expect(await api("/v1/health/trips/missing-trip")).toMatchObject({ status:404, json:{ code:"not_found" } })

    const aging = (await api("/v1/health/trips/estimates" + query)).json.product_estimates[0]
    expect((await call("/__control/clock",{ body:{ advance_seconds:600 } })).status).toBe(200)
    expect(await api("/v1/health/trips",{ body:{ ...plain, fare_id:aging.estimate_info.fare.fare_id } })).toMatchObject({ status:422, json:{ code:"fare_expired" } })

    const page = await api("/v1/health/trips?limit=2")
    expect(page).toMatchObject({ status:200, json:{ count:4, limit:2, offset:0 } })
    expect(page.json.trips.map((trip: Json) => trip.request_id)).toEqual([stranded.json.request_id,removable.json.request_id])
    expect((await api("/v1/health/trips?limit=2&offset=3")).json.trips.map((trip: Json) => trip.request_id)).toEqual([id])
    expect(await api("/v1/health/trips?limit=51")).toMatchObject({ status:400, json:{ fields:{ limit:expect.any(String) } } })

    const other = (await tokenFor(creds,"clinic-b")).json.access_token
    expect((await call("/v1/health/trips",{ ns:"clinic-b", headers:{ authorization:"Bearer " + other } })).json).toMatchObject({ count:0, trips:[] })
    expect((await call("/__control/state")).json.state.deliveries).toHaveLength(hooks.length)
    expect(await foreignHost(provider.origin,"/v1/health/trips")).toBe(403)
    expect((await call("/__control/reset",{ body:{} })).status).toBe(200)
    expect((await api("/v1/health/trips")).status).toBe(401)
    expect((await call("/v1/health/trips",{ ns:"clinic-b", headers:{ authorization:"Bearer " + other } })).status).toBe(200)
  } finally {
    sink.close()
    await provider.stop()
  }
})

test("Uber Health still answers the API caller when a loopback webhook receiver never responds", async () => {
  const provider = await startProvider("uber-health")
  const held: string[] = []
  const sink = createServer(req => { held.push(String(req.url)) })
  sink.listen(0,"127.0.0.1")
  await once(sink,"listening")
  const address = sink.address()
  const hookUrl = "http://127.0.0.1:" + String(typeof address === "object" && address ? address.port : 0) + "/silent"
  try {
    const call = client(provider.origin)
    const creds = { client_id:"sim-uber-health-client-id", client_secret:"sim-uber-health-client-secret", grant_type:"client_credentials", scope:"health" }
    const auth = { authorization:"Bearer " + String((await call("/oauth/v2/token",{ body:new URLSearchParams(creds) })).json.access_token) }
    const query = "?pickup_latitude=37.7749&pickup_longitude=-122.4194&dropoff_latitude=37.7936&dropoff_longitude=-122.3965"
    const product = (await call("/v1/health/trips/estimates" + query,{ headers:auth })).json.product_estimates[0].product.product_id
    const trip = await call("/v1/health/trips",{ headers:auth, body:{ guest:{ first_name:"Rowan", phone_number:"+15555550188" },
      pickup:{ latitude:37.7749, longitude:-122.4194 }, dropoff:{ latitude:37.7936, longitude:-122.3965 }, product_id:product } })
    expect((await call("/__control/webhook",{ body:{ url:hookUrl } })).status).toBe(200)
    const started = Date.now()
    expect(await call("/__control/advance",{ body:{ request_id:trip.json.request_id } })).toMatchObject({ status:200, json:{ status:"accepted" } })
    expect(Date.now() - started).toBeLessThan(10_000)
    expect(held).toEqual(["/silent"])
    expect((await call("/__control/state")).json.state.deliveries).toEqual([expect.objectContaining({ status:"accepted", response_status:0 })])
    expect((await call("/v1/health/trips/" + String(trip.json.request_id),{ headers:auth })).json.status).toBe("accepted")
  } finally {
    sink.closeAllConnections()
    sink.close()
    await provider.stop()
  }
}, 30_000)

test("RxNav and openFDA answer drug lookups, label searches and their refusals from synthetic fixtures", async () => {
  const rx = await startProvider("rxnav")
  const fda = await startProvider("openfda")
  try {
    const nav = client(rx.origin)
    expect((await nav("/REST/rxcui.json?name=ibuprofen")).json).toEqual({ idGroup:{ name:"ibuprofen", rxnormId:["5640"] } })
    expect((await nav("/REST/rxcui.json?name=ibuprofen 200 MG Oral Tablet")).json).toEqual({ idGroup:{ name:"ibuprofen 200 MG Oral Tablet", rxnormId:["310965"] } })
    expect((await nav("/REST/rxcui.json?name=IBUPROFEN 200 mg oral tablet")).json.idGroup.rxnormId).toEqual(["310965"])
    expect((await nav("/REST/drugs.json?name=ibuprofen 200 MG Oral Tablet")).json.drugGroup.conceptGroup[1].conceptProperties.map((c: Json) => c.rxcui)).toEqual(["310965"])
    expect((await nav("/REST/approximateTerm.json?term=ibuprofen 200 MG Oral Tablet&maxEntries=1")).json.approximateGroup.candidate)
      .toEqual([expect.objectContaining({ rxcui:"310965", score:"10.00", rank:"1" })])
    expect((await nav("/REST/rxcui.json?name=notadrug")).json).toEqual({ idGroup:{ name:"notadrug" } })
    expect((await nav("/REST/rxcui.json?name=ibuprofin&search=2")).json.idGroup.rxnormId).toEqual(["5640"])
    expect((await nav("/REST/rxcui.json")).status).toBe(400)
    const drugs = (await nav("/REST/drugs.json?name=metformin")).json.drugGroup
    expect(drugs.conceptGroup.find((g: Json) => g.tty === "SCD").conceptProperties.map((c: Json) => c.rxcui)).toEqual(["861007","861004"])
    expect((await nav("/REST/drugs.json?name=unobtainium")).json).toEqual({ drugGroup:{ name:null } })
    const related = (await nav("/REST/rxcui/310965/allrelated.json")).json.allRelatedGroup
    const group = (tty: string) => related.conceptGroup.find((g: Json) => g.tty === tty)
    expect(group("IN").conceptProperties[0]).toMatchObject({ rxcui:"5640", name:"ibuprofen", tty:"IN", language:"ENG", suppress:"N" })
    expect(group("DF").conceptProperties.map((c: Json) => c.name)).toEqual(["Oral Tablet"])
    expect(group("SBD")).toEqual({ tty:"SBD" })
    expect((await nav("/REST/rxcui/1/allrelated.json")).json.allRelatedGroup.conceptGroup.every((g: Json) => !("conceptProperties" in g))).toBe(true)
    expect((await nav("/REST/approximateTerm.json?term=acetaminophn&maxEntries=1")).json.approximateGroup.candidate)
      .toEqual([expect.objectContaining({ rxcui:"161", name:"acetaminophen", rank:"1", source:"RXNORM" })])
    expect((await nav("/REST/approximateTerm.json?term=x&maxEntries=0")).status).toBe(400)
    expect((await nav("/REST/spellingsuggestions.json?name=ibuprofin")).json.suggestionGroup.suggestionList).toEqual({ suggestion:["ibuprofen"] })
    expect((await nav("/REST/rxcui/723/properties.json")).json.properties).toMatchObject({ name:"amoxicillin", tty:"IN" })
    expect((await nav("/REST/rxcui/310965/ndcs.json")).json.ndcGroup.ndcList.ndc).toEqual(["72001010101","72001010102","72002021401","72002021402"])
    expect((await nav("/REST/interaction/list.json?rxcuis=5640+161")).status).toBe(404)
    expect((await nav("/REST/rxcui.json?name=ibuprofen&api_key=anything")).status).toBe(400)
    expect(await foreignHost(rx.origin,"/REST/rxcui.json?name=ibuprofen")).toBe(403)

    const label = client(fda.origin)
    const meta = { disclaimer:expect.any(String), terms:"https://open.fda.gov/terms/", license:"https://open.fda.gov/license/" }
    const ibuprofen = await label('/drug/label.json?search=openfda.generic_name:"ibuprofen"&limit=5')
    expect(ibuprofen).toMatchObject({ status:200, json:{ meta:{ ...meta, results:{ skip:0, limit:5, total:2 } } } })
    expect(ibuprofen.json.results.map((r: Json) => r.openfda.brand_name[0])).toEqual(["Ibuprofen","Pain Reliever IB"])
    expect(ibuprofen.json.results[0]).toMatchObject({ purpose:[expect.stringContaining("NSAID")], openfda:{ rxcui:["310965"], product_type:["HUMAN OTC DRUG"] } })
    expect((await label('/drug/label.json?search=openfda.generic_name:"ibuprofen"')).json.results).toHaveLength(1)
    const both = await label('/drug/label.json?search=openfda.manufacturer_name.exact:"Example Generics LLC"+AND+openfda.product_type:prescription&limit=10')
    expect(both.json.results.map((r: Json) => r.openfda.generic_name[0])).toEqual(["METFORMIN HYDROCHLORIDE","LISINOPRIL"])
    expect((await label("/drug/label.json?search=openfda.generic_name:lisinopril+openfda.generic_name:amoxicillin&limit=10")).json.meta.results.total).toBe(2)
    expect((await label("/drug/label.json?search=_exists_:boxed_warning&limit=10")).json.meta.results.total).toBe(2)
    expect((await label("/drug/label.json?search=effective_time:[20250101+TO+20250630]&limit=10")).json.results.map((r: Json) => r.effective_time)).toEqual(["20250612","20250301"])
    expect((await label("/drug/label.json?sort=effective_time:desc")).json.results[0].effective_time).toBe("20251104")
    expect((await label("/drug/label.json?count=openfda.manufacturer_name.exact")).json.results[0]).toEqual({ term:"Cedar Hollow Laboratories Inc.", count:2 })
    expect(await label("/drug/label.json?limit=1001")).toMatchObject({ status:400, json:{ error:{ code:"BAD_REQUEST", message:expect.stringContaining("Limit cannot exceed 1000") } } })
    expect(await label("/drug/label.json?skip=25001")).toMatchObject({ status:400, json:{ error:{ code:"BAD_REQUEST", message:"Skip value must 25000 or less." } } })
    expect(await label("/drug/label.json?search=openfda.brand_name:zzzz")).toEqual(expect.objectContaining({ status:404, json:{ error:{ code:"NOT_FOUND", message:"No matches found!" } } }))
    expect((await label('/drug/label.json?search=openfda.brand_name:"unbalanced')).status).toBe(400)
    const brands = async (search: string) => (await label("/drug/label.json?limit=10&search=" + search)).json.results.map((r: Json) => r.openfda.brand_name[0])
    expect(await brands("(openfda.generic_name:ibuprofen)")).toEqual(["Ibuprofen","Pain Reliever IB"])
    expect(await brands("openfda.generic_name:ibuprofen+AND+NOT+openfda.brand_name:IB")).toEqual(["Ibuprofen"])
    expect(await brands("openfda.generic_name:ibuprofen+NOT+openfda.brand_name:IB")).toEqual(["Ibuprofen"])
    expect(await brands("(openfda.generic_name:lisinopril+OR+openfda.generic_name:amoxicillin)+AND+NOT+_exists_:boxed_warning")).toEqual(["Amoxicillin"])
    expect(await brands("openfda.brand_name:ibu*")).toEqual(["Ibuprofen"])
    for (const search of ["openfda.generic_name:(ibuprofen+OR+metformin)","(openfda.generic_name:ibuprofen","openfda.generic_name:ibuprofen)","NOT",
      "openfda.generic_name:ibuprofen+AND","openfda.brand_name:ib*uprofen","openfda.brand_name:ibupr?fen","openfda.brand_name.exact:Ibu*"])
      expect(await label("/drug/label.json?search=" + search)).toMatchObject({ status:400, json:{ error:{ code:"BAD_REQUEST", message:"Syntax error in search parameter" } } })
    expect(await label("/drug/label.json?api_key=not-a-marker")).toMatchObject({ status:403, json:{ error:{ code:"API_KEY_INVALID" } } })
    expect((await label("/drug/label.json?api_key=sim-openfda-api-key")).status).toBe(200)
    expect((await label("/drug/event.json")).status).toBe(404)

    expect((await label("/__control/state")).json.state.requests).toBeGreaterThan(10)
    expect((await label("/__control/state",{ ns:"clinic-b" })).json.state).toEqual({ requests:0, lastQuery:null })
    expect((await label("/__control/reset",{ body:{} })).status).toBe(200)
    expect(fda.getState("clinic-a")).toEqual({ requests:0, lastQuery:null })
  } finally {
    await rx.stop()
    await fda.stop()
  }
})

function fields(bytes: Uint8Array) {
  const out: { no:number, value:number | Uint8Array }[] = []
  let pos = 0
  const varint = () => {
    let [result,scale,byte] = [0,1,128]
    while (byte >= 128) {
      byte = bytes[pos++] ?? 0
      result += (byte & 127) * scale
      scale *= 128
    }
    return result
  }
  while (pos < bytes.length) {
    const tag = varint()
    if ((tag & 7) === 0) out.push({ no:Math.floor(tag / 8), value:varint() })
    else if ((tag & 7) === 2) {
      const length = varint()
      out.push({ no:Math.floor(tag / 8), value:bytes.subarray(pos,pos + length) })
      pos += length
    } else throw new Error("Unexpected wire type " + String(tag & 7))
  }
  return out
}
const nested = (bytes: Uint8Array, no: number) => fields(bytes).filter(f => f.no === no).map(f => f.value as Uint8Array)
const scalar = (bytes: Uint8Array, no: number) => fields(bytes).find(f => f.no === no)?.value
const string = (bytes: Uint8Array, no: number) => Buffer.from(scalar(bytes,no) as Uint8Array).toString("utf8")
function varints(bytes: Uint8Array) {
  const values: number[] = []
  let [value,scale] = [0,1]
  for (const byte of bytes) {
    value += (byte & 127) * scale
    scale *= 128
    if (byte < 128) {
      values.push(value)
      ;[value,scale] = [0,1]
    }
  }
  return values
}

test("the vector map serves a MapLibre style, TileJSON, Mapbox Vector Tiles, glyphs and sprites to another origin", async () => {
  const provider = await startProvider("openfreemap")
  try {
    const { origin } = provider
    const get = (path: string, ns = "map-a") => fetch(origin + path,{ redirect:"error", headers:{ origin:"http://localhost:5173", "x-vibestack-namespace":ns } })
    const styleResponse = await get("/styles/liberty")
    expect(styleResponse.headers.get("access-control-allow-origin")).toBe("*")
    const style = await styleResponse.json()
    expect(style).toMatchObject({ version:8, sources:{ openmaptiles:{ type:"vector", url:origin + "/planet" } },
      glyphs:origin + "/fonts/{fontstack}/{range}.pbf", sprite:origin + "/sprites/ofm" })
    expect(style.layers.map((l: Json) => l["source-layer"]).filter(Boolean)).toEqual(expect.arrayContaining(["water","transportation","building","place","poi"]))
    expect((await get("/styles/positron")).status).toBe(200)
    expect((await get("/styles/unknown")).status).toBe(404)
    const tilejson = await (await get("/planet")).json()
    expect(tilejson).toMatchObject({ tilejson:"3.0.0", tiles:[origin + "/tiles/{z}/{x}/{y}.pbf"], minzoom:0, maxzoom:14 })
    expect(tilejson.vector_layers.map((l: Json) => l.id)).toEqual(["water","water_name","park","transportation","building","place","poi"])

    const z = 14
    const x = Math.floor((-122.4185 + 180) / 360 * 2 ** z)
    const sin = Math.sin(37.7715 * Math.PI / 180)
    const y = Math.floor((0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * 2 ** z)
    const tileResponse = await get(`/tiles/${z}/${x}/${y}.pbf`)
    expect(tileResponse.headers.get("content-type")).toBe("application/x-protobuf")
    const tile = new Uint8Array(await tileResponse.arrayBuffer())
    const layers = nested(tile,3)
    expect(layers.map(layer => string(layer,1))).toEqual(expect.arrayContaining(["transportation","building","place","poi"]))
    for (const layer of layers) {
      expect(scalar(layer,15)).toBe(2)
      expect(scalar(layer,5)).toBe(4096)
      const keys = nested(layer,3).map(k => Buffer.from(k).toString("utf8"))
      for (const feature of nested(layer,2)) {
        const tags = varints(scalar(feature,2) as Uint8Array)
        expect(tags.length % 2).toBe(0)
        expect(tags.filter((_,i) => i % 2 === 0).every(t => t < keys.length)).toBe(true)
        const geometry = varints(scalar(feature,4) as Uint8Array)
        expect(geometry[0]! & 7).toBe(1)
        if (scalar(feature,3) === 3) expect(geometry.at(-1)).toBe(7 | 1 << 3)
      }
    }
    const building = layers.find(layer => string(layer,1) === "building")!
    expect(nested(building,3).map(k => Buffer.from(k).toString("utf8"))).toContain("render_height")
    const low = new Uint8Array(await (await get("/tiles/0/0/0.pbf")).arrayBuffer())
    expect(nested(low,3).map(layer => string(layer,1))).toEqual(["water","place"])
    expect((await get("/tiles/15/0/0.pbf")).status).toBe(404)
    expect((await get("/tiles/2/4/0.pbf")).status).toBe(404)

    const glyphs = new Uint8Array(await (await get("/fonts/Noto%20Sans%20Regular/0-255.pbf")).arrayBuffer())
    const [stack] = nested(glyphs,1)
    expect(string(stack!,1)).toBe("Noto Sans Regular")
    expect(string(stack!,2)).toBe("0-255")
    const shapes = nested(stack!,3)
    expect(shapes).toHaveLength(95)
    const letter = shapes.find(g => scalar(g,1) === 65)!
    expect((scalar(letter,2) as Uint8Array).length).toBe(((scalar(letter,3) as number) + 6) * ((scalar(letter,4) as number) + 6))
    const empty = nested(new Uint8Array(await (await get("/fonts/Noto%20Sans%20Bold/256-511.pbf")).arrayBuffer()),1)
    expect(nested(empty[0]!,3)).toHaveLength(0)
    expect((await get("/fonts/Noto%20Sans%20Regular/0-300.pbf")).status).toBe(404)
    expect((await get("/fonts/Comic%20Serif/0-255.pbf")).status).toBe(404)

    expect(await (await get("/sprites/ofm.json")).json()).toMatchObject({ hospital_11:{ x:0, y:0, width:15, height:15, pixelRatio:1 } })
    expect(await (await get("/sprites/ofm@2x.json")).json()).toMatchObject({ pharmacy_11:{ x:30, width:30, pixelRatio:2 } })
    const png = Buffer.from(await (await get("/sprites/ofm@2x.png")).arrayBuffer())
    expect(png.subarray(1,4).toString()).toBe("PNG")
    expect([png.readUInt32BE(16),png.readUInt32BE(20)]).toEqual([150,30])

    expect((await fetch(origin + "/planet",{ method:"POST" })).status).toBe(405)
    expect(await foreignHost(origin,"/planet")).toBe(403)
    expect(provider.getState("map-a")).toMatchObject({ styles:2, tilejson:1, tiles:2, glyphs:2, sprites:3 })
    expect(provider.getState("map-b")).toEqual({ styles:0, tilejson:0, tiles:0, glyphs:0, sprites:0 })
    await fetch(origin + "/__control/reset",{ method:"POST", headers:{ "x-vibestack-namespace":"map-a", "content-type":"application/json" }, body:"{}" })
    expect((await (await get("/__control/state")).json()).state.tiles).toBe(0)
  } finally { await provider.stop() }
})

test.each([
  ["uber-health",(o: string) => ({ UBER_HEALTH_BASE_URL:o, UBER_API_BASE_URL:o, UBER_AUTH_BASE_URL:o })],
  ["rxnav",(o: string) => ({ RXNAV_BASE_URL:o, RXNORM_API_URL:o + "/REST" })],
  ["openfda",(o: string) => ({ OPENFDA_BASE_URL:o })],
  ["openfreemap",(o: string) => ({ OPENFREEMAP_BASE_URL:o, MAP_STYLE_URL:o + "/styles/liberty", OPENMAPTILES_TILEJSON_URL:o + "/planet" })]
])("the %s launch advertises the base URLs its clients read", async (service,expected) => {
  const child = spawn(process.execPath,["emulators/providers.ts",service,"--json"],{
    cwd:new URL("../",import.meta.url), env:{ PORT:"0" }, stdio:["ignore","pipe","inherit"], timeout:45000
  })
  const closed = once(child,"close")
  const lines = createInterface({ input:child.stdout })
  try {
    const [line] = await once(lines,"line",{ signal:AbortSignal.timeout(30000) })
    const launch = JSON.parse(line)
    expect(launch).toEqual({ service, origin:expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+$/), environment:expected(launch.origin) })
    expect((await fetch(launch.origin + "/__control/state",{ redirect:"error" })).status).toBe(200)
  } finally {
    lines.close()
    child.kill()
    await closed
  }
},60000)
