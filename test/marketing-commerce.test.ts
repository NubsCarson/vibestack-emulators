// spec/index.md, "Story: Enter a simulation"
import { createHash, createHmac } from "node:crypto"
import { once } from "node:events"
import { createServer, request } from "node:http"
import { test, expect } from "vitest"
import { startProvider } from "../emulators/providers.ts"

type Hit = { headers: Record<string,string|string[]|undefined>, body: string }
type Provider = Awaited<ReturnType<typeof startProvider>>

const sha = (text: string) => createHash("sha256").update(text).digest("hex")
const hmac = (algorithm: string, key: string, data: string, encoding: "hex" | "base64" = "hex") => createHmac(algorithm,key).update(data).digest(encoding)
const today = () => new Date().toISOString().slice(0,10)

async function receiver() {
  const hits: Hit[] = []
  const server = createServer((req,res) => {
    const chunks: Buffer[] = []
    req.on("data",chunk => chunks.push(chunk))
    req.on("end",() => {
      hits.push({headers:req.headers,body:Buffer.concat(chunks).toString("utf8")})
      res.end("ok")
    })
  })
  server.listen(0,"127.0.0.1")
  await once(server,"listening")
  const address = server.address()
  const port = typeof address === "object" && address ? address.port : 0
  return {url:"http://127.0.0.1:" + String(port) + "/hooks",hits,close:() => new Promise(resolve => server.close(resolve))}
}

function client(origin: string, base: Record<string,string>) {
  return async (method: string, path: string, data?: unknown, headers: Record<string,string> = {}, ns = "desk") => {
    const form = data instanceof URLSearchParams
    const response = await fetch(origin + path,{method,redirect:"manual",
      headers:{"x-vibestack-namespace":ns,...(data === undefined ? {} : {"content-type":form ? "application/x-www-form-urlencoded" : "application/json"}),...base,...headers},
      ...(data === undefined ? {} : {body:form ? data.toString() : JSON.stringify(data)})})
    const text = await response.text()
    const json = text && /json/.test(response.headers.get("content-type") ?? "") ? JSON.parse(text) : text
    return {status:response.status,body:json,headers:response.headers}
  }
}

async function foreign(origin: string, method: string, path: string, headers: Record<string,string>) {
  const url = new URL(origin)
  const req = request({host:url.hostname,port:url.port,method,path,headers})
  req.end()
  const [res] = await once(req,"response")
  res.resume()
  return res.statusCode
}

async function foreignHost(origin: string) {
  const host = {host:"api.example.com"}
  const page = {origin:"https://attacker.example.net"}
  return [
    await foreign(origin,"GET","/v1/anything",host), await foreign(origin,"GET","/__control/state?all=true",host),
    await foreign(origin,"POST","/__control/reset",host), await foreign(origin,"GET","/__control/requests",host),
    await foreign(origin,"GET","/__control/state",page), await foreign(origin,"POST","/__control/reset",page),
    await foreign(origin,"GET","/__control/state",{origin:"http://localhost:5173"}),
  ]
}

async function isolation(provider: Provider, call: ReturnType<typeof client>, path: string, read: (body: unknown) => number) {
  expect(await foreignHost(provider.origin)).toEqual([403,403,403,403,403,403,200])
  const own = await call("GET",path)
  expect(read(own.body)).toBeGreaterThan(0)
  expect(read((await call("GET",path,undefined,{},"other")).body)).toBe(0)
  expect((await call("POST","/__control/reset",{})).status).toBe(200)
  expect(read((await call("GET",path)).body)).toBe(0)
}

async function run(id: string, journey: (provider: Provider) => Promise<void>) {
  const provider = await startProvider(id)
  try { await journey(provider) } finally { await provider.stop() }
}

test("Dub shortens links, redirects with click tracking, tracks leads and sales, and signs webhooks", () => run("dub", async provider => {
  const call = client(provider.origin,{authorization:"Bearer dub_sim_workspace_key"})
  const hooks = await receiver()
  try {
    expect((await call("GET","/links",undefined,{authorization:""})).body).toMatchObject({error:{code:"unauthorized"}})
    const wrong = await call("GET","/links",undefined,{authorization:"Bearer dub_live_other"})
    expect(wrong.status).toBe(401)
    expect(wrong.body).toEqual({error:{code:"unauthorized",message:"Unauthorized: Invalid API key.",doc_url:"https://dub.co/docs/api-reference/errors#unauthorized"}})
    expect((await call("POST","/__control/webhooks",{url:"https://hooks.example.com/dub"})).status).toBe(400)
    expect((await call("POST","/__control/webhooks",{url:hooks.url,events:["link.clicked","lead.created","sale.created"]})).status).toBe(200)
    const created = await call("POST","/links",{url:"https://shop.example.com/spring",key:"spring",trackConversion:true,externalId:"promo-1",utm_source:"newsletter"})
    expect(created.status).toBe(200)
    expect(created.body).toMatchObject({id:expect.stringMatching(/^link_/),domain:"dub.sh",key:"spring",trackConversion:true,externalId:"promo-1",
      shortLink:provider.origin + "/dub.sh/spring",clicks:0,workspaceId:expect.stringMatching(/^ws_/),utm_source:"newsletter"})
    expect(created.body).not.toHaveProperty("createdAtMs")
    expect((await call("POST","/links",{url:"https://shop.example.com/other",key:"spring"})).body).toMatchObject({error:{code:"conflict"}})
    expect((await call("POST","/links",{key:"nourl"})).status).toBe(422)
    expect((await call("POST","/links",{url:"not a url"})).body).toMatchObject({error:{code:"bad_request"}})
    expect((await call("POST","/links",{url:"javascript:alert(1)"})).body).toMatchObject({error:{code:"bad_request",message:"Invalid destination URL"}})
    for (const [field,value,path] of [["ios","javascript:alert(1)","ios"],["android","data:text/html,hi","android"],["expiredUrl","not a url","expiredUrl"],["geo",{US:"not a url"},"geo.US"]] as const) {
      const refused = await call("POST","/links",{url:"https://shop.example.com/geo",[field]:value})
      expect(refused.status).toBe(422)
      expect(refused.body).toMatchObject({error:{code:"unprocessable_entity",message:'Validation error: Invalid URL at "' + path + '"'}})
    }
    expect((await call("POST","/links",{url:"https://shop.example.com/x",domain:"short.example.org"})).status).toBe(403)
    expect((await call("GET","/links/info?domain=dub.sh&key=spring")).body.id).toBe(created.body.id)
    expect((await call("GET","/links/info?externalId=promo-1")).body.id).toBe(created.body.id)
    expect((await call("GET","/links/info?linkId=link_missing")).status).toBe(404)
    expect((await call("GET","/links/info")).status).toBe(400)
    const redirect = await fetch(created.body.shortLink,{redirect:"manual",headers:{"x-vibestack-namespace":"desk",
      "user-agent":"Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",referer:"https://news.example.net/post"}})
    expect(redirect.status).toBe(302)
    const location = new URL(redirect.headers.get("location") ?? "")
    expect(location.origin + location.pathname).toBe("https://shop.example.com/spring")
    const clickId = location.searchParams.get("dub_id") ?? ""
    expect(clickId).toMatch(/^\w{16}$/)
    expect((await fetch(provider.origin + "/dub.sh/missing",{redirect:"manual",headers:{"x-vibestack-namespace":"desk"}})).status).toBe(404)
    const clicked = hooks.hits.at(-1)
    expect(clicked?.headers["dub-signature"]).toBe(hmac("sha256","whsec_sim_dub_signing_secret",clicked?.body ?? ""))
    expect(JSON.parse(clicked?.body ?? "{}")).toMatchObject({event:"link.clicked",data:{click:{id:clickId,device:"Mobile",os:"iOS",referer:"news.example.net"},link:{key:"spring",clicks:1}}})
    expect((await call("POST","/track/lead",{clickId:"nope",eventName:"Sign up",customerExternalId:"cust-1"})).status).toBe(404)
    expect((await call("POST","/track/lead",{clickId,eventName:"Sign up"})).status).toBe(422)
    const lead = await call("POST","/track/lead",{clickId,eventName:"Sign up",customerExternalId:"cust-1",customerName:"Avery Example",customerEmail:"avery@example.com"})
    expect(lead.body).toEqual({click:{id:clickId},customer:{name:"Avery Example",email:"avery@example.com",avatar:null,externalId:"cust-1"}})
    expect(JSON.parse(hooks.hits.at(-1)?.body ?? "{}")).toMatchObject({event:"lead.created",data:{eventName:"Sign up",customer:{externalId:"cust-1"},click:{id:clickId}}})
    const sale = {customerExternalId:"cust-1",amount:4900,paymentProcessor:"stripe",invoiceId:"inv_1001"}
    expect((await call("POST","/track/sale",sale)).body).toMatchObject({eventName:"Purchase",customer:{externalId:"cust-1"},sale:{amount:4900,currency:"usd"}})
    const delivered = hooks.hits.length
    expect((await call("POST","/track/sale",sale)).status).toBe(200)
    expect(hooks.hits.length).toBe(delivered)
    expect((await call("POST","/track/sale",{customerExternalId:"nobody",amount:100})).body).toEqual({eventName:"Purchase",customer:null,sale:null})
    expect((await call("POST","/track/sale",{customerExternalId:"cust-1",amount:-1})).status).toBe(422)
    expect(JSON.parse(hooks.hits.at(-1)?.body ?? "{}")).toMatchObject({event:"sale.created",data:{sale:{amount:4900,invoiceId:"inv_1001"}}})
    expect((await call("GET","/analytics?event=composite&groupBy=count&interval=24h")).body).toEqual({clicks:1,leads:1,sales:1,saleAmount:4900})
    expect((await call("GET","/analytics?groupBy=devices&linkId=" + created.body.id)).body).toEqual([{device:"Mobile",clicks:1}])
    const series = (await call("GET","/analytics?groupBy=timeseries&interval=7d")).body
    expect(series.length).toBeGreaterThanOrEqual(7)
    expect(series.reduce((n: number,row: {clicks:number}) => n + row.clicks,0)).toBe(1)
    expect((await call("GET","/analytics?event=sales&groupBy=top_links")).body).toMatchObject([{link:created.body.id,sales:1,saleAmount:4900}])
    expect((await call("GET","/analytics?groupBy=everything")).body).toMatchObject({error:{code:"unprocessable_entity"}})
    expect((await call("GET","/analytics?interval=forever")).status).toBe(422)
    const upserted = await call("PUT","/links/upsert",{url:"https://shop.example.com/fall"})
    expect((await call("PUT","/links/upsert",{url:"https://shop.example.com/fall",title:"Fall"})).body).toMatchObject({id:upserted.body.id,title:"Fall"})
    const bulk = await call("POST","/links/bulk",[{url:"https://shop.example.com/a"},{url:"https://shop.example.com/b",domain:"short.example.org"}])
    expect(bulk.body).toMatchObject([{url:"https://shop.example.com/a"},{error:"Domain does not belong to workspace.",code:"forbidden"}])
    expect((await call("GET","/links?sortBy=clicks&sortOrder=desc&pageSize=1")).body).toMatchObject([{key:"spring"}])
    expect((await call("GET","/links/count")).body).toBe(3)
    expect((await call("PATCH","/links/ext_promo-1",{key:upserted.body.key})).status).toBe(409)
    expect((await call("PATCH","/links/ext_promo-1",{title:"Spring"})).body).toMatchObject({id:created.body.id,title:"Spring"})
    expect((await call("PATCH","/links/ext_promo-1",{geo:{US:"not a url"}})).status).toBe(422)
    expect((await call("PATCH","/links/ext_promo-1",{url:"javascript:alert(1)"})).status).toBe(400)
    expect((await call("PUT","/links/upsert",{url:"https://shop.example.com/fall",ios:"javascript:alert(1)"})).status).toBe(422)
    expect((await call("POST","/links/bulk",[{url:"https://shop.example.com/c",android:"javascript:alert(1)"}])).body).toMatchObject([{code:"unprocessable_entity"}])
    expect((await call("GET","/links/info?externalId=promo-1")).body).toMatchObject({url:"https://shop.example.com/spring",geo:null,ios:null})
    expect((await call("GET","/links/count")).body).toBe(3)
    expect((await call("DELETE","/links/" + created.body.id)).body).toEqual({id:created.body.id})
    expect((await call("DELETE","/links/" + created.body.id)).status).toBe(404)
    const state = (await call("GET","/__control/state")).body.state
    expect(state.deliveries.every((d: {status:number}) => d.status === 200)).toBe(true)
    expect(JSON.stringify(state)).not.toContain("dub_sim_workspace_key")
    await isolation(provider,call,"/links/count",body => Number(body))
  } finally { await hooks.close() }
}),60000)

test("Printful lists store products, quotes shipping, confirms and ships orders with webhooks", () => run("printful", async provider => {
  const call = client(provider.origin,{authorization:"Bearer sim-printful-token"})
  const hooks = await receiver()
  try {
    expect((await call("GET","/store/products",undefined,{authorization:""})).body).toMatchObject({code:401,error:{reason:"Unauthorized"}})
    expect((await call("GET","/store/products",undefined,{authorization:"Bearer other"})).status).toBe(401)
    expect((await call("GET","/store/products")).body).toMatchObject({code:200,result:[{external_id:"trail-tee",variants:3},{external_id:"harbor-poster"}],paging:{total:2,offset:0,limit:20}})
    expect((await call("GET","/store/products?limit=500")).status).toBe(400)
    expect((await call("GET","/store/products/@trail-tee")).body.result.sync_variants).toHaveLength(3)
    expect((await call("GET","/store/products/999")).body).toMatchObject({code:404,error:{reason:"NotFound"}})
    const recipient = {name:"Avery Example",address1:"100 Example Street",city:"Springfield",state_code:"CA",country_code:"US",zip:"90001"}
    const rates = await call("POST","/shipping/rates",{recipient,items:[{external_variant_id:"trail-tee-m",quantity:2}]})
    expect(rates.body.result).toMatchObject([{id:"STANDARD",currency:"USD"},{id:"STANDARD_EXPRESS"}])
    expect((await call("POST","/shipping/rates",{recipient,items:[]})).status).toBe(400)
    expect((await call("POST","/webhooks",{url:"https://hooks.example.com/pf",types:["order_created"]})).status).toBe(400)
    expect((await call("POST","/webhooks",{url:hooks.url,types:["order_teleported"]})).status).toBe(400)
    expect((await call("POST","/webhooks",{url:hooks.url,types:["order_created","order_updated","package_shipped"]})).body.result).toMatchObject({url:hooks.url})
    expect((await call("POST","/orders",{recipient:{...recipient,address1:undefined},items:[{sync_variant_id:401002,quantity:1}]})).body.result).toBe("Recipient: Address is missing")
    expect((await call("POST","/orders",{recipient,items:[{variant_id:1}]})).body.result).toBe("Item 0: Variant not found")
    const order = await call("POST","/orders",{external_id:"order-1001",recipient,items:[{sync_variant_id:401002,quantity:2},{external_variant_id:"harbor-poster-18x24"}]})
    expect(order.body.result).toMatchObject({external_id:"order-1001",status:"draft",costs:{subtotal:"35.15",currency:"USD"},shipments:[]})
    expect(JSON.parse(hooks.hits.at(-1)?.body ?? "{}")).toMatchObject({type:"order_created",retries:0,data:{order:{id:order.body.result.id}}})
    expect((await call("POST","/orders",{external_id:"order-1001",recipient,items:[{sync_variant_id:401002}]})).status).toBe(400)
    const id = String(order.body.result.id)
    expect((await call("POST","/__control/orders/" + id + "/ship")).status).toBe(409)
    expect((await call("POST","/orders/@order-1001/confirm")).body.result.status).toBe("pending")
    expect((await call("POST","/orders/" + id + "/confirm")).body.result).toBe("Only draft orders can be confirmed")
    expect((await call("POST","/__control/orders/" + id + "/ship")).body.order).toMatchObject({status:"fulfilled",shipments:[{carrier:"USPS"}]})
    expect(hooks.hits.map(h => JSON.parse(h.body).type)).toEqual(["order_created","order_updated","package_shipped","order_updated"])
    expect((await call("DELETE","/orders/" + id)).status).toBe(400)
    expect((await call("GET","/orders/@order-1001")).body.result.status).toBe("fulfilled")
    expect((await call("GET","/orders/12345")).status).toBe(404)
    await isolation(provider,call,"/orders",body => (body as {result:unknown[]}).result.length)
  } finally { await hooks.close() }
}),60000)

test("Lob verifies test addresses, creates idempotent mail pieces and signs tracking events", () => run("lob", async provider => {
  const basic = (key: string) => "Basic " + Buffer.from(key + ":").toString("base64")
  const call = client(provider.origin,{authorization:basic("test_sim_lob_api_key")})
  const hooks = await receiver()
  try {
    expect((await call("GET","/v1/postcards",undefined,{authorization:""})).body).toMatchObject({error:{status_code:401,code:"unauthorized"}})
    expect((await call("GET","/v1/postcards",undefined,{authorization:basic("live_other")})).status).toBe(401)
    const verify = async (primary_line: string) => (await call("POST","/v1/us_verifications",{primary_line,zip_code:"11111"})).body
    expect(await verify("missing unit")).toMatchObject({deliverability:"deliverable_missing_unit",object:"us_verification",deliverability_analysis:{dpv_confirmation:"D"}})
    expect(await verify("undeliverable no match")).toMatchObject({deliverability:"undeliverable"})
    expect(await verify("residential house")).toMatchObject({deliverability:"deliverable",components:{record_type:"street"}})
    expect((await call("POST","/v1/us_verifications",{city:"Springfield"})).body).toMatchObject({error:{status_code:422,code:"invalid"}})
    expect((await call("POST","/__control/webhooks",{url:hooks.url,events:["postcard.created","postcard.mailed","letter.deleted"]})).status).toBe(200)
    const to = {name:"Avery Example",address_line1:"100 Example Street",address_city:"Springfield",address_state:"CA",address_zip:"90001"}
    expect((await call("POST","/v1/postcards",{to,front:"<html>Front</html>",back:"<html>Back</html>"})).body.error).toEqual({message:"use_type is required",status_code:422,code:"invalid"})
    expect((await call("POST","/v1/postcards",{to:{name:"No Street"},front:"f",back:"b",use_type:"marketing"})).status).toBe(422)
    const postcard = {to,front:"<html>Front</html>",back:"<html>Back</html>",use_type:"marketing",size:"6x9",metadata:{campaign:"spring"}}
    const first = await call("POST","/v1/postcards",postcard,{"idempotency-key":"psc-spring-1"})
    expect(first.body).toMatchObject({id:expect.stringMatching(/^psc_\w{32}$/),object:"postcard",size:"6x9",use_type:"marketing",to:{id:expect.stringMatching(/^adr_/),address_line1:"100 Example Street"},tracking_events:[]})
    expect((await call("POST","/v1/postcards",postcard,{"idempotency-key":"psc-spring-1"})).body.id).toBe(first.body.id)
    expect(hooks.hits).toHaveLength(1)
    const [created] = hooks.hits
    const stamp = String(created?.headers["lob-signature-timestamp"])
    expect(created?.headers["lob-signature"]).toBe(hmac("sha256","sim-lob-webhook-secret",stamp + "." + (created?.body ?? "")))
    expect(JSON.parse(created?.body ?? "{}")).toMatchObject({object:"event",reference_id:first.body.id,event_type:{id:"postcard.created",resource:"postcards"}})
    expect((await call("POST","/v1/letters",{to,file:"<html>Hi</html>",color:false,use_type:"operational"})).body.error.message).toBe("from is required")
    const letter = await call("POST","/v1/letters",{to,from:to,file:"<html>Hi</html>",color:false,use_type:"operational"})
    expect(letter.body).toMatchObject({id:expect.stringMatching(/^ltr_/),object:"letter",color:false,double_sided:true})
    expect((await call("GET","/v1/postcards/" + first.body.id)).body.id).toBe(first.body.id)
    expect((await call("GET","/v1/postcards/psc_missing")).body).toMatchObject({error:{status_code:404,code:"not_found"}})
    expect((await call("POST","/__control/" + first.body.id + "/advance")).body.postcard.tracking_events).toMatchObject([{name:"Mailed",object:"tracking_event"}])
    expect(JSON.parse(hooks.hits.at(-1)?.body ?? "{}")).toMatchObject({event_type:{id:"postcard.mailed"}})
    expect((await call("DELETE","/v1/postcards/" + first.body.id)).body).toMatchObject({error:{code:"not_deletable"}})
    expect((await call("DELETE","/v1/letters/" + letter.body.id)).body).toEqual({id:letter.body.id,deleted:true})
    expect((await call("DELETE","/v1/letters/" + letter.body.id)).status).toBe(404)
    expect((await call("POST","/__control/" + letter.body.id + "/advance")).status).toBe(409)
    expect((await call("GET","/v1/postcards?limit=1")).body).toMatchObject({object:"list",count:1,total_count:1,next_url:null})
    await isolation(provider,call,"/v1/postcards",body => (body as {total_count:number}).total_count)
  } finally { await hooks.close() }
}),60000)

test("4over serves its catalog and accepts signed orders", () => run("4over", async provider => {
  const sign = (method: string) => hmac("sha256",sha("sim-4over-private-key"),method)
  const raw = client(provider.origin,{})
  const get = (path: string, ns = "desk") => raw("GET",path + (path.includes("?") ? "&" : "?") + "apikey=sim-4over-public-key&signature=" + sign("GET"),undefined,{},ns)
  const post = (path: string, data: unknown, signature = sign("POST")) => raw("POST",path,data,{authorization:"API sim-4over-public-key:" + signature})
  expect((await raw("GET","/printproducts/categories")).status).toBe(401)
  expect((await raw("GET","/printproducts/categories?apikey=sim-4over-public-key&signature=" + sign("POST"))).status).toBe(401)
  const categories = await get("/printproducts/categories")
  expect(categories.body).toMatchObject({entities:[{name:"Business Cards"},{name:"Postcards"}],totalResults:2})
  const products = await get("/printproducts/categories/" + categories.body.entities[0].id + "/products?max=1")
  expect(products.body).toMatchObject({entities:[{product_code:"14PT-BC-MATTE"}],totalResults:2,maximumPages:2})
  const product = (await get("/printproducts/products/" + products.body.entities[0].product_uuid)).body
  const [runsizes,colors,turns] = product.product_option_groups
  expect(runsizes.product_option_group_name).toBe("Runsize")
  expect((await get("/printproducts/products/" + product.product_uuid + "/baseprices")).body.entities).toHaveLength(6)
  expect((await get("/printproducts/products/00000000-0000-4000-a000-000000000000")).status).toBe(404)
  const turn = turns.options.find((o: {runsize:string,colorspec:string}) => o.runsize === "500" && o.colorspec === "4/4")
  const job = {product_uuid:product.product_uuid,runsize_uuid:turn.runsize_uuid,colorspec_uuid:turn.colorspec_uuid,turnaroundtime_uuid:turn.option_uuid,
    option_uuids:[],dropship:true,sets:1,files:{set_001:{job_name:"cards",files:{fr:"file-front",bk:"file-back"}}},
    ship_to:{firstname:"Avery",lastname:"Example",address:"100 Example Street",city:"Springfield",state:"CA",zipcode:"90001",country:"US"},
    shipper:{shipping_method:"UPS Ground",shipping_code:"03"}}
  expect(colors.options).toHaveLength(2)
  expect((await post("/orders",{order_id:"po-1",jobs:[job]},sign("GET"))).status).toBe(401)
  expect((await post("/orders",{order_id:"po-1",jobs:[job]})).body).toMatchObject({order_status:"Fail",errors:[{message:{code:"409",description:"You must post a payment at the time of order."}}]})
  const payment = {requested_currency:{currency_code:"USD"},profile_token:"sandbox-profile"}
  const partial = await post("/orders",{order_id:"po-2",is_test_order:true,jobs:[job,{...job,runsize_uuid:"bad"}],payment})
  expect(partial.body).toMatchObject({order_status:"Warning",errors:[{job_status:"Failed",message:{description:"Invalid runsize_uuid for product"}}]})
  const order = await post("/orders",{order_id:"po-3",is_test_order:true,jobs:[job],payment})
  expect(order.body).toMatchObject({order_status:"Success",customer_order_id:"po-3",payment_response:{payment_provider:"Sandbox"}})
  const [jobId] = Object.keys(order.body.job_ids)
  expect(jobId).toMatch(/^X\d+-001$/)
  expect((await post("/orders",{order_id:"po-3",jobs:[job],payment})).body.errors[0].message.code).toBe("409")
  expect((await get("/orders/" + jobId + "/status")).body.entities).toMatchObject([{status:"Order Received"}])
  expect((await raw("POST","/__control/jobs/" + jobId + "/advance")).body.status).toBe("Files Approved")
  expect((await get("/orders/" + jobId + "/status")).body.entities[0].status).toBe("Files Approved")
  expect((await get("/orders/" + jobId + "/status","other")).status).toBe(404)
  expect(await foreignHost(provider.origin)).toEqual([403,403,403,403,403,403,200])
  expect((await raw("POST","/__control/reset",{})).status).toBe(200)
  expect((await get("/orders/" + jobId + "/status")).status).toBe(404)
}),60000)

test("Meta Marketing API manages campaigns, reports deterministic insights and deduplicates conversions", () => run("meta-ads", async provider => {
  const call = client(provider.origin,{authorization:"Bearer sim-meta-access-token"})
  const act = "/v21.0/act_100000000000001"
  expect((await call("GET",act + "/campaigns",undefined,{authorization:""})).body.error).toMatchObject({code:2500,type:"OAuthException"})
  expect((await call("GET",act + "/campaigns?access_token=other",undefined,{authorization:""})).body.error.code).toBe(190)
  const form = (fields: Record<string,string>) => new URLSearchParams(fields)
  expect((await call("POST",act + "/campaigns",form({name:"Spring",objective:"OUTCOME_TRAFFIC"}))).body.error).toMatchObject({code:100,error_subcode:1885419})
  expect((await call("POST",act + "/campaigns",form({name:"Spring",objective:"CLICKS",special_ad_categories:"[]"}))).body.error.code).toBe(100)
  const campaign = (await call("POST",act + "/campaigns",form({name:"Fictional Spring",objective:"OUTCOME_TRAFFIC",special_ad_categories:"[]",status:"ACTIVE",daily_budget:"5000"}))).body
  expect(campaign.id).toMatch(/^\d{18}$/)
  const adset = (await call("POST",act + "/adsets",{name:"US adults",campaign_id:campaign.id,billing_event:"IMPRESSIONS",optimization_goal:"LINK_CLICKS",
    targeting:{geo_locations:{countries:["US"]}},status:"ACTIVE"})).body
  expect((await call("POST",act + "/ads",{name:"Ad",adset_id:adset.id,creative:{creative_id:"404"}})).body.error.code).toBe(100)
  const creative = (await call("POST",act + "/adcreatives",{name:"Creative",object_story_spec:{page_id:"300000000000001"}})).body
  const ad = (await call("POST",act + "/ads",{name:"Ad",adset_id:adset.id,creative:{creative_id:creative.id},status:"ACTIVE"})).body
  expect((await call("GET","/v21.0/" + ad.id + "?fields=name,effective_status,campaign_id")).body).toEqual({id:ad.id,name:"Ad",effective_status:"ACTIVE",campaign_id:campaign.id})
  expect((await call("GET",act + "/campaigns?fields=name,status")).body).toMatchObject({data:[{id:campaign.id,name:"Fictional Spring",status:"ACTIVE"}],paging:{cursors:{}}})
  const report = async () => (await call("GET","/v21.0/" + campaign.id + "/insights?fields=campaign_name,impressions,clicks,spend&date_preset=today")).body
  const first = await report()
  expect(first.data).toMatchObject([{campaign_name:"Fictional Spring",impressions:expect.stringMatching(/^\d+$/),date_start:today(),date_stop:today()}])
  expect(await report()).toEqual(first)
  expect((await call("GET",act + "/insights?fields=impressions&level=ad&date_preset=today")).body.data).toMatchObject([{impressions:first.data[0].impressions}])
  expect((await call("GET",act + "/insights?fields=bogus")).body.error.code).toBe(100)
  expect((await call("POST","/v21.0/" + campaign.id,form({status:"PAUSED"}))).body).toEqual({success:true})
  expect((await report()).data).toEqual([])
  expect((await call("GET","/v21.0/" + ad.id + "?fields=effective_status")).body.effective_status).toBe("CAMPAIGN_PAUSED")
  expect((await call("GET","/v21.0/999")).body.error).toMatchObject({code:100,error_subcode:33})
  const event = {event_name:"Purchase",event_time:Math.floor(Date.now() / 1000),event_id:"order-1001",action_source:"website",
    user_data:{em:[sha("avery@example.com")],client_user_agent:"Mozilla/5.0"},custom_data:{currency:"USD",value:49}}
  const pixel = "/v21.0/200000000000001/events"
  expect((await call("POST",pixel,{data:[event]})).body).toMatchObject({events_received:1,messages:[]})
  expect((await call("POST",pixel,{data:[event]})).body.events_received).toBe(1)
  expect((await call("POST",pixel,{data:[{...event,event_time:1600000000}]})).body.error).toMatchObject({code:100,error_subcode:2804003})
  expect((await call("POST",pixel,{data:[{...event,user_data:{em:["avery@example.com"],client_user_agent:"x"}}]})).body.error.error_subcode).toBe(2804024)
  expect((await call("POST","/v21.0/123/events",{data:[event]})).body.error.error_subcode).toBe(33)
  expect((await call("GET","/__control/state")).body.state.pixels["200000000000001"]).toMatchObject({received:2,deduplicated:1})
  await isolation(provider,call,act + "/campaigns",body => (body as {data:unknown[]}).data.length)
}),60000)

test("Google Ads answers GAQL, mutates campaigns and uploads click conversions", () => run("google-ads", async provider => {
  const call = client(provider.origin,{authorization:"Bearer ya29.sim-google-ads-token","developer-token":"sim-google-ads-developer-token"})
  const base = "/v21/customers/1234567890"
  expect((await call("POST",base + "/googleAds:searchStream",{query:"SELECT customer.id FROM customer"},{authorization:""})).body.error).toMatchObject({code:401,status:"UNAUTHENTICATED"})
  expect((await call("POST",base + "/googleAds:searchStream",{query:"SELECT customer.id FROM customer"},{"developer-token":""})).status).toBe(401)
  expect((await call("POST",base + "/googleAds:searchStream",{query:"SELECT customer.id FROM customer"},{"developer-token":"other"})).body.error.details[0].errors[0].errorCode)
    .toEqual({authorizationError:"DEVELOPER_TOKEN_NOT_APPROVED"})
  expect((await call("GET","/v21/customers:listAccessibleCustomers")).body).toEqual({resourceNames:["customers/1234567890","customers/9876543210"]})
  expect((await call("POST","/v21/customers/5550001111/googleAds:search",{query:"SELECT customer.id FROM customer"})).status).toBe(403)
  const stream = async (query: string) => (await call("POST",base + "/googleAds:searchStream",{query})).body
  expect(await stream("SELECT campaign.id, campaign.name, campaign.status FROM campaign ORDER BY campaign.id")).toMatchObject([{
    results:[{campaign:{resourceName:base.slice(5) + "/campaigns/20000000001",id:"20000000001",name:"Fictional Spring Sale",status:"ENABLED"}},{campaign:{id:"20000000002",status:"PAUSED"}}],
    fieldMask:"campaign.id,campaign.name,campaign.status"}])
  const daily = await stream("SELECT campaign.id, segments.date, metrics.clicks, metrics.cost_micros FROM campaign WHERE campaign.status = 'ENABLED' AND segments.date DURING LAST_7_DAYS")
  expect(daily[0].results).toHaveLength(7)
  expect(daily[0].results[0]).toMatchObject({campaign:{id:"20000000001"},segments:{date:expect.any(String)},metrics:{clicks:expect.stringMatching(/^\d+$/)}})
  expect((await stream("SELECT campaign.id, segments.date, metrics.clicks, metrics.cost_micros FROM campaign WHERE campaign.status = 'ENABLED' AND segments.date DURING LAST_7_DAYS"))[0].results).toEqual(daily[0].results)
  const failure = async (query: string) => (await call("POST",base + "/googleAds:searchStream",{query})).body.error.details[0].errors[0].errorCode.queryError
  expect(await failure("SELECT campaign_budget.id FROM campaign")).toBe("PROHIBITED_RESOURCE_TYPE_IN_SELECT_CLAUSE")
  expect(await failure("SELECT campaign.colour FROM campaign")).toBe("UNRECOGNIZED_FIELD")
  expect(await failure("SELECT campaign.id FROM nowhere")).toBe("INVALID_RESOURCE_NAME")
  expect(await failure("SELECT campaign.id, segments.date FROM campaign")).toBe("MISSING_DATE_FILTER")
  expect(await failure("SELECT campaign.id FROM campaign LIMIT 0")).toBe("LIMIT_VALUE_MUST_BE_POSITIVE")
  const budget = (await call("POST",base + "/campaignBudgets:mutate",{operations:[{create:{name:"Fictional fall budget",amountMicros:"25000000",deliveryMethod:"STANDARD"}}]})).body
  const budgetName = budget.results[0].resourceName
  expect(budgetName).toMatch(/^customers\/1234567890\/campaignBudgets\/\d+$/)
  const create = {name:"Fictional Fall",advertisingChannelType:"SEARCH",status:"PAUSED",campaignBudget:budgetName,manualCpc:{}}
  expect((await call("POST",base + "/campaigns:mutate",{operations:[{create},{create:{...create,name:"Fictional Spring Sale"}}]})).body.error.details[0].errors[0])
    .toMatchObject({errorCode:{campaignError:"DUPLICATE_CAMPAIGN_NAME"},location:{fieldPathElements:[{fieldName:"operations",index:1}]}})
  expect((await call("POST",base + "/campaigns:mutate",{operations:[{create}],validateOnly:true})).body).toEqual({})
  const partial = (await call("POST",base + "/campaigns:mutate",{partialFailure:true,operations:[{create:{...create,campaignBudget:"customers/1234567890/campaignBudgets/1"}},{create}]})).body
  expect(partial.results[0]).toEqual({})
  expect(partial.results[1].resourceName).toMatch(/campaigns\/\d+$/)
  expect(partial.partialFailureError.details[0].errors[0].errorCode).toEqual({campaignError:"CAMPAIGN_BUDGET_NOT_FOUND"})
  const fall = partial.results[1].resourceName
  expect((await call("POST",base + "/campaigns:mutate",{operations:[{update:{resourceName:fall,status:"ENABLED"}}]})).status).toBe(400)
  expect((await call("POST",base + "/campaigns:mutate",{operations:[{update:{resourceName:fall,status:"ENABLED"},updateMask:"status"}],responseContentType:"MUTABLE_RESOURCE"})).body.results[0])
    .toMatchObject({resourceName:fall,campaign:{status:"ENABLED",name:"Fictional Fall"}})
  expect((await stream("SELECT campaign.name FROM campaign WHERE campaign.name LIKE 'Fictional Fall%'"))[0].results).toHaveLength(1)
  const conversion = {gclid:"Cj0KCQiAfictional123",conversionAction:"customers/1234567890/conversionActions/987654321",conversionDateTime:new Date(Date.now() - 86_400_000).toISOString().slice(0,10) + " 10:00:00+00:00",conversionValue:49,currencyCode:"USD"}
  expect((await call("POST",base + ":uploadClickConversions",{conversions:[conversion]})).status).toBe(400)
  const upload = (await call("POST",base + ":uploadClickConversions",{partialFailure:true,conversions:[conversion,{...conversion,conversionAction:"customers/1234567890/conversionActions/1"}]})).body
  expect(upload.results[0]).toEqual({gclid:conversion.gclid,conversionAction:conversion.conversionAction,conversionDateTime:conversion.conversionDateTime})
  expect(upload.partialFailureError.details[0].errors[0]).toMatchObject({errorCode:{conversionUploadError:"NO_CONVERSION_ACTION_FOUND"},location:{fieldPathElements:[{fieldName:"conversions",index:1}]}})
  expect((await call("POST",base + ":uploadClickConversions",{partialFailure:true,conversions:[conversion]})).body.partialFailureError.details[0].errors[0].errorCode)
    .toEqual({conversionUploadError:"CLICK_CONVERSION_ALREADY_EXISTS"})
  await isolation(provider,call,"/__control/state",body => (body as {state:{conversions:unknown[]}}).state.conversions.length)
}),60000)

test("TikTok Marketing API creates campaigns, reports by day and deduplicates events", () => run("tiktok-ads", async provider => {
  const call = client(provider.origin,{"access-token":"sim-tiktok-access-token"})
  const api = "/open_api/v1.3"
  const advertiser_id = "7000000000000000001"
  expect((await call("GET",api + "/campaign/get/?advertiser_id=" + advertiser_id,undefined,{"access-token":""})).body).toMatchObject({code:40104})
  const revoked = await call("GET",api + "/campaign/get/?advertiser_id=" + advertiser_id,undefined,{"access-token":"other"})
  expect([revoked.status,revoked.body.code]).toEqual([200,40105])
  expect((await call("POST",api + "/campaign/create/",{advertiser_id:"1",campaign_name:"x",objective_type:"TRAFFIC"})).body.code).toBe(40001)
  expect((await call("POST",api + "/campaign/create/",{advertiser_id,campaign_name:"Fictional Fall",objective_type:"TRAFFIC",budget_mode:"BUDGET_MODE_DAY",budget:10})).body.code).toBe(40002)
  const created = (await call("POST",api + "/campaign/create/",{advertiser_id,campaign_name:"Fictional Fall",objective_type:"TRAFFIC",budget_mode:"BUDGET_MODE_DAY",budget:80})).body
  expect(created).toMatchObject({code:0,message:"OK",request_id:expect.any(String),data:{campaign_id:expect.stringMatching(/^\d{19}$/),operation_status:"ENABLE"}})
  expect((await call("POST",api + "/campaign/create/",{advertiser_id,campaign_name:"Fictional Fall",objective_type:"TRAFFIC"})).body.code).toBe(40002)
  const filtering = encodeURIComponent(JSON.stringify({campaign_ids:[created.data.campaign_id]}))
  expect((await call("GET",api + "/campaign/get/?advertiser_id=" + advertiser_id + "&filtering=" + filtering)).body.data).toMatchObject({list:[{campaign_name:"Fictional Fall"}],page_info:{total_number:1}})
  const report = async (extra = "") => (await call("GET",api + "/report/integrated/get/?advertiser_id=" + advertiser_id + "&report_type=BASIC&data_level=AUCTION_CAMPAIGN" +
    "&dimensions=" + encodeURIComponent('["campaign_id","stat_time_day"]') + "&metrics=" + encodeURIComponent('["spend","impressions","clicks"]') + extra)).body
  const rows = await report("&start_date=" + today() + "&end_date=" + today())
  expect(rows.data.list).toHaveLength(2)
  expect(rows.data.list[0]).toMatchObject({dimensions:{stat_time_day:today() + " 00:00:00"},metrics:{impressions:expect.stringMatching(/^\d+$/)}})
  expect((await report("&start_date=2026-01-01&end_date=2026-03-01")).code).toBe(40002)
  expect((await report()).code).toBe(40002)
  expect((await call("POST",api + "/campaign/status/update/",{advertiser_id,campaign_ids:[created.data.campaign_id],operation_status:"DISABLE"})).body.code).toBe(0)
  expect((await report("&start_date=" + today() + "&end_date=" + today())).data.list).toHaveLength(1)
  const event = {event:"CompletePayment",event_time:Math.floor(Date.now() / 1000),event_id:"order-1001",user:{email:sha("avery@example.com")},properties:{currency:"USD",value:49}}
  const track = (data: unknown[], source = "CSIMPIXEL00000000001") => call("POST",api + "/event/track/",{event_source:"web",event_source_id:source,data})
  expect((await track([event])).body.code).toBe(0)
  expect((await track([event])).body.code).toBe(0)
  expect((await track([event],"CUNKNOWN")).body.code).toBe(40002)
  expect((await track([{...event,user:{email:"avery@example.com"}}])).body.code).toBe(40002)
  expect((await call("GET","/__control/state")).body.state).toMatchObject({received:2,deduplicated:1})
  await isolation(provider,call,api + "/campaign/get/?advertiser_id=" + advertiser_id + "&filtering=" + filtering,body => (body as {data:{list:unknown[]}}).data.list.length)
}),60000)

test("Reddit Ads API manages campaigns and deduplicates conversion events", () => run("reddit-ads", async provider => {
  const call = client(provider.origin,{authorization:"Bearer sim-reddit-ads-token"})
  const account = "/api/v3/ad_accounts/a2_fictional01/campaigns"
  expect((await call("GET",account,undefined,{authorization:""})).body).toMatchObject({error:{code:"UNAUTHORIZED"}})
  expect((await call("GET",account,undefined,{authorization:"Bearer other"})).status).toBe(401)
  expect((await call("POST",account,{data:{name:"Fictional Fall"}})).body.error).toMatchObject({code:"VALIDATION_ERROR",fields:[{field:"objective"}]})
  const created = (await call("POST",account,{data:{name:"Fictional Fall",objective:"CLICKS",configured_status:"ACTIVE"}})).body.data
  expect(created).toMatchObject({id:expect.stringMatching(/^\d+$/),ad_account_id:"a2_fictional01",configured_status:"ACTIVE"})
  expect((await call("GET",account + "?page.size=1")).body).toMatchObject({data:[{id:created.id}],pagination:{next_url:null}})
  expect((await call("PATCH","/api/v3/campaigns/" + created.id,{data:{configured_status:"PAUSED"}})).body.data.effective_status).toBe("PAUSED")
  expect((await call("PATCH","/api/v3/campaigns/" + created.id,{data:{configured_status:"OFF"}})).status).toBe(400)
  expect((await call("GET","/api/v3/campaigns/1")).status).toBe(404)
  expect((await call("GET","/api/v3/ad_accounts/a2_other/campaigns")).status).toBe(404)
  const event = {event_at:new Date().toISOString(),action_source:"WEBSITE",type:{tracking_type:"PURCHASE"},click_id:"rdt-click-1",
    metadata:{conversion_id:"order-1001",currency:"USD",value:49},user:{email:sha("avery@example.com")}}
  const pixel = "/api/v3/pixels/a2_fictionalpx1/conversion_events"
  expect((await call("POST",pixel,{data:{events:[event]}})).body.data.message).toBe("Successfully processed 1 conversion events.")
  expect((await call("POST",pixel,{data:{events:[event]}})).status).toBe(200)
  expect((await call("POST",pixel,{data:{events:[{...event,type:{tracking_type:"CUSTOM"}}]}})).body.error.fields[0].field).toBe("data.events[0].type.custom_event_name")
  expect((await call("POST",pixel,{data:{events:[{...event,event_at:"2020-01-01T00:00:00Z"}]}})).status).toBe(400)
  expect((await call("POST","/api/v3/pixels/a2_other/conversion_events",{data:{events:[event]}})).status).toBe(404)
  expect((await call("GET","/__control/state")).body.state).toMatchObject({received:2,deduplicated:1})
  await isolation(provider,call,account,body => (body as {data:unknown[]}).data.length)
}),60000)

test("X Ads API checks OAuth 1.0a signatures, manages campaigns and line items, and deduplicates conversions", () => run("x-ads", async provider => {
  const percent = (text: string) => encodeURIComponent(text).replace(/[!'()*]/g,c => "%" + c.charCodeAt(0).toString(16).toUpperCase())
  let nonce = 0
  const signed = (method: string, path: string, secret = "sim-x-ads-consumer-secret") => {
    const url = new URL(provider.origin + path)
    const oauth: Record<string,string> = {oauth_consumer_key:"sim-x-ads-consumer-key",oauth_token:"sim-x-ads-access-token",oauth_nonce:"n" + String(++nonce),
      oauth_timestamp:String(Math.floor(Date.now() / 1000)),oauth_signature_method:"HMAC-SHA1",oauth_version:"1.0"}
    const params = [...Object.entries(oauth),...url.searchParams].map(([k,v]) => [percent(k),percent(v)]).sort(([a = "",x = ""],[b = "",y = ""]) => a.localeCompare(b) || x.localeCompare(y))
      .map(([k,v]) => k + "=" + v).join("&")
    const signature = hmac("sha1",percent(secret) + "&" + percent("sim-x-ads-token-secret"),[method,percent(url.origin + url.pathname),percent(params)].join("&"),"base64")
    return "OAuth " + Object.entries({...oauth,oauth_signature:signature}).map(([k,v]) => k + '="' + percent(v) + '"').join(", ")
  }
  const raw = client(provider.origin,{})
  const call = (method: string, path: string, data?: unknown, ns = "desk") => raw(method,path,data,{authorization:signed(method,path)},ns)
  expect((await raw("GET","/12/accounts")).body).toMatchObject({errors:[{code:"UNAUTHORIZED_ACCESS"}],request:{params:{}}})
  expect((await raw("GET","/12/accounts",undefined,{authorization:signed("GET","/12/accounts","wrong-secret")})).status).toBe(401)
  expect((await raw("GET","/12/accounts?count=5",undefined,{authorization:signed("GET","/12/accounts")})).status).toBe(401)
  expect((await call("GET","/12/accounts")).body.data).toMatchObject([{id:"18ce55fict",name:"Fictional Outfitters"}])
  const account = "/12/accounts/18ce55fict"
  expect((await call("POST",account + "/campaigns?name=" + percent("Fictional Fall"))).body.errors.map((e: {parameter:string}) => e.parameter)).toEqual(["funding_instrument_id","daily_budget_amount_local_micro"])
  expect((await call("POST",account + "/campaigns?name=Fall&funding_instrument_id=other&daily_budget_amount_local_micro=50000000")).body.errors[0].code).toBe("INVALID_PARAMETER")
  const campaign = (await call("POST",account + "/campaigns?name=" + percent("Fictional Fall") + "&funding_instrument_id=fisim1&daily_budget_amount_local_micro=50000000&entity_status=PAUSED")).body
  expect(campaign).toMatchObject({request:{params:{account_id:"18ce55fict",name:"Fictional Fall"}},data:{name:"Fictional Fall",entity_status:"PAUSED",daily_budget_amount_local_micro:50000000,servable:false}})
  const id = campaign.data.id
  expect((await call("POST",account + "/line_items?campaign_id=" + id + "&objective=WEBSITE_CLICKS&product_type=PROMOTED_TWEETS&placements=EVERYWHERE")).body.errors[0].parameter).toBe("placements")
  const line = (await call("POST",account + "/line_items?campaign_id=" + id + "&objective=WEBSITE_CLICKS&product_type=PROMOTED_TWEETS&placements=ALL_ON_TWITTER&bid_amount_local_micro=1500000")).body.data
  expect(line).toMatchObject({campaign_id:id,placements:["ALL_ON_TWITTER"],bid_amount_local_micro:1500000,bid_strategy:"MAX"})
  expect((await call("GET",account + "/line_items?campaign_ids=" + id)).body.data).toHaveLength(1)
  expect((await call("PUT",account + "/campaigns/" + id + "?entity_status=ACTIVE")).body.data.entity_status).toBe("ACTIVE")
  expect((await call("DELETE",account + "/campaigns/" + id)).body.data.deleted).toBe(true)
  expect((await call("GET",account + "/campaigns/" + id)).status).toBe(404)
  expect((await call("GET","/12/accounts/other/campaigns")).status).toBe(404)
  const conversion = {conversion_time:new Date().toISOString(),event_id:"tw-simpx1-simev1",identifiers:[{twclid:"twclid-fictional-1"}],conversion_id:"order-1001",number_items:1,price_currency:"USD",value:"49.00"}
  const measure = "/12/measurement/conversions/simpx1"
  expect((await call("POST",measure,{conversions:[conversion]})).body).toMatchObject({data:{conversions_processed:1},request:{params:{pixel_id:"simpx1"}}})
  expect((await call("POST",measure,{conversions:[conversion]})).status).toBe(200)
  expect((await call("POST",measure,{conversions:[{...conversion,event_id:"tw-other-1"}]})).status).toBe(400)
  expect((await call("POST","/12/measurement/conversions/other",{conversions:[conversion]})).status).toBe(404)
  expect((await call("GET","/__control/state")).body.state).toMatchObject({received:2,deduplicated:1})
  await isolation(provider,(method,path,data,_headers,ns) => call(method,path,data,ns),account + "/line_items?with_deleted=true",body => (body as {data:unknown[]}).data.length)
}),60000)
