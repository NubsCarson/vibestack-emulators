import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { get } from "node:http"
import { startProvider } from "../emulators/providers.ts"
import { dataServices } from "../emulators/data/index.ts"
import { discoveryService } from "./discovery.mjs"

const hostStatus = (port,host) => new Promise((resolve,reject) =>
  get({host:"127.0.0.1",port,path:"/health",headers:{host}},response => { response.resume();resolve(response.statusCode) }).on("error",reject))
const post = value => ({method:"POST",body:JSON.stringify(value),headers:{"content-type":"application/json"}})
const range = bytes => ({headers:{range:"bytes="+bytes}})
const stations = ["news","classical","oldies","bigband","jazz","country",
  "npr-news","classical-mpr","wqxr","wbgo","wwoz","bluegrass-country"]

async function radio({request,state}) {
  const digests = new Set()
  for (const id of stations) {
    const path = "/"+id+".mp3"
    const head = await request(path,{method:"HEAD"})
    assert.equal(head.headers.get("accept-ranges"),"bytes")
    assert.equal(head.headers.get("content-type"),"audio/wav")
    assert.equal((await head.arrayBuffer()).byteLength,0)
    const track = Buffer.from(await (await request(path)).arrayBuffer())
    assert.equal(Number(head.headers.get("content-length")),track.length)
    assert.equal(track.toString("ascii",0,4),"RIFF")
    assert.equal(track.toString("ascii",8,12),"WAVE")
    assert.equal(track.readUInt32LE(40),track.length-44)
    assert.equal(track.readUInt32LE(28)*5,track.length-44)
    digests.add(createHash("sha256").update(track).digest("hex"))
  }
  assert.equal(digests.size,12)
  assert.deepEqual((await state()).played,stations)
  const path = "/news.mp3"
  const full = Buffer.from(await (await request(path)).arrayBuffer())
  for (const [spec,first,last] of [["0-43",0,43],["-6",full.length-6,full.length-1],["9-",9,full.length-1]]) {
    const part = await request(path,range(spec),206)
    assert.equal(part.headers.get("content-range"),"bytes "+first+"-"+last+"/"+full.length)
    assert.deepEqual(Buffer.from(await part.arrayBuffer()),full.subarray(first,last+1))
  }
  for (const spec of ["99-20","-","-0",full.length+"-","1-2,4-7"]) {
    const invalid = await request(path,range(spec),416)
    assert.equal(invalid.headers.get("content-range"),"bytes */"+full.length)
    assert.equal((await invalid.arrayBuffer()).byteLength,0)
  }
  await (await request("/unknown.mp3",{},404)).json()
}

async function connectivity({request,api,state}) {
  await request("/generate_204",{},204)
  await request("/generate_204",{method:"HEAD"},204)
  assert.equal((await state()).checks,2)
  await api("/__control/mode",post({mode:"offline"}))
  assert.equal((await api("/generate_204",{},503)).error,"offline")
  await api("/__control/mode",post({mode:"portal"}),400)
  await api("/portal",{},404)
  await api("/__control/mode",post({mode:"online"}))
  await request("/generate_204",{},204)
}

async function redis({api,state}) {
  const command = async (...args) => (await api("/",post(args))).result
  assert.equal(await command("ping"),"PONG")
  assert.equal(await command("SET","count",3,"NX"),"OK")
  assert.equal(await command("SET","count",8,"NX"),null)
  const batch = await api("/pipeline",post([
    ["INCR","count"],["MGET","count","missing"],["EXPIRE","count",3600],
    ["HSET","fixture","color","blue","size","L"],["HSETNX","fixture","color","red"],
    ["HGET","fixture","color"],["HMGET","fixture","size","missing"],
  ]))
  assert.deepEqual(batch.map(row => row.result),[4,["4",null],1,2,0,"blue",["L",null]])
  assert.ok(await command("TTL","count") > 0)
  assert.equal(await command("DEL","count"),1)
  assert.equal(await command("GET","count"),null)
  assert.equal(await command("HSET","__proto__","constructor","isolated"),1)
  assert.equal(await command("HGET","__proto__","constructor"),"isolated")
  assert.equal(await command("HGET","other","constructor"),null)
  const keyed = (token,args) => ({...post(args),headers:{"content-type":"application/json",authorization:"Bearer "+token}})
  assert.equal((await api("/",keyed("sim-redis-token",["SET","marked","1"]))).result,"OK")
  await api("/",keyed("live-token",["SET","refused","1"]),400)
  assert.equal(await command("EXISTS","refused"),0)
  await api("/pipeline",post([["SET","denied","x"],["EVAL","unused"]]),400)
  assert.equal(await command("EXISTS","denied"),0)
  assert.equal((await api("/",{...post(["HGET","fixture","color"]),headers:{"content-type":"application/json","x-vibestack-namespace":"other"}})).result,null)
  await api("/__control/reset",post({}),200,"other")
  assert.ok(!JSON.stringify(await state()).includes("blue"))
  assert.equal(await command("HGET","fixture","color"),"blue")
}

async function openMeteo({api}) {
  const result = await api("/v1/search?name=San+Francisco")
  assert.deepEqual(result.results.map(p => p.country_code),["PH","US"])
  assert.equal((await api("/v1/search?name=London&count=1")).results[0].country_code,"GB")
  assert.deepEqual(await api("/v1/search?name=NoSuchTown"),{generationtime_ms:0.1})
  const path = "/v1/forecast?latitude=37.7749&longitude=-122.4194&forecast_days=1"
  const forecast = await api(path)
  assert.equal(forecast.current.temperature_2m,62.4)
  assert.deepEqual(forecast.daily.time,["2026-12-08"])
  assert.ok(Object.values(forecast.daily).every(row => row.length === 1))
  await api("/v1/forecast?latitude=99&longitude=1",{},400)
  await api("/v1/forecast",{},400)
  await api(path,post({}),405)
}

async function nominatim({api}) {
  const path = "/search?format=jsonv2&addressdetails=1&q=San+Francisco,+CA"
  await api(path,{headers:{"user-agent":"curl"}},403)
  assert.deepEqual((await api(path)).map(place => place.place_id),[2])
  assert.equal((await api("/search?q=London+UK"))[0].address.country_code,"gb")
  assert.deepEqual(await api("/search?q=Unknown"),[])
  await api("/weatherapi/locationforecast/2.0/compact",{},404)
}

async function met({api}) {
  const path = "/weatherapi/locationforecast/2.0/compact"
  await api(path,{headers:{"user-agent":"node"}},403)
  await api(path+"?lat=91&lon=30",{},422)
  const result = await api(path+"?lat=37.77&lon=-122.4")
  assert.deepEqual(result.geometry.coordinates,[-122.4,37.77,0])
  assert.equal(result.properties.meta.units.air_temperature,"celsius")
  assert.equal(result.properties.timeseries[0].data.instant.details.air_temperature,17)
  assert.equal(result.properties.timeseries.length,4)
}

async function maps({request,api}) {
  const places = "/places.googleapis.com/v1/places"
  const center = {latitude:38.9072,longitude:-77.0369}
  const query = post({textQuery:"Starbucks",rankPreference:"DISTANCE",locationBias:{circle:{center}}})
  query.headers["x-goog-fieldmask"] = "places.id,places.displayName"
  const ranked = await api(places+":searchText",query)
  assert.equal(ranked.places[0].id,"qa-starbucks-16th-k")
  assert.deepEqual(Object.keys(ranked.places[0]).sort(),["displayName","id"])
  const place = await api(places+"/"+ranked.places[0].id)
  assert.equal(place.displayName.text,"Starbucks")
  await api(places+"/unknown",{},404)
  const nearby = post({locationRestriction:{circle:{center,radius:250}},maxResultCount:2})
  assert.equal((await api(places+":searchNearby",nearby)).places.length,2)
  await api(places+":searchNearby",post({}),400)
  const geocode = "/maps.googleapis.com/maps/api/geocode/json"
  assert.equal((await api(geocode+"?address=Market")).results[0].place_id,"qa-1-market-st-sf")
  assert.equal((await api(geocode+"?latlng=38.9071,-77.0368")).status,"OK")
  assert.deepEqual(await api(geocode+"?address=Market&key=sim-google-maps-key"),await api(geocode+"?address=Market"))
  assert.deepEqual(await api(places+"/"+place.id,{headers:{"x-goog-api-key":"sim-google-maps-key"}}),place)
  await api(geocode+"?address=Market&key=live-key",{},400)
  await api(places+"/"+place.id,{headers:{"x-goog-api-key":"live-key"}},400)
  const route = "/routes.googleapis.com/directions/v2:computeRoutes"
  const payload = {origin:{location:{latLng:center}},destination:{location:{latLng:place.location}}}
  const directions = (await api(route,post(payload))).routes[0]
  assert.ok(directions.distanceMeters > 0)
  assert.equal(directions.legs[0].steps.length,2)
  assert.ok(directions.polyline.encodedPolyline.length)
  await api(route,post({}),400)
  const tiles = "/tile.googleapis.com/v1/"
  const session = await api(tiles+"createSession",post({}))
  const tile = tiles+"2dtiles/11/12/14"
  await api(tile,{},401)
  const png = await request(tile+"?session="+session.session)
  assert.equal(png.headers.get("content-type"),"image/png")
  const bytes = Buffer.from(await png.arrayBuffer())
  assert.equal(bytes.toString("hex",0,8),"89504e470d0a1a0a")
  assert.equal(bytes.readUInt32BE(16),session.tileWidth)
  assert.equal(bytes.readUInt32BE(20),session.tileHeight)
}

const tests = {radio,"connectivity-check":connectivity,"redis-rest":redis,"open-meteo":openMeteo,nominatim,met,"google-maps":maps,discovery:discoveryService}

export async function runDataSmoke() {
  assert.deepEqual(Object.keys(tests).sort(),Object.keys(dataServices).sort())
  for (const [id,exercise] of Object.entries(tests)) {
    const provider = await startProvider(id)
    try {
      assert.match(provider.origin,/^http:\/\/127\.0\.0\.1:\d+$/)
      const request = async (path,options={},expected=200,run="desk") => {
        const url = new URL(path,provider.origin)
        assert.equal(url.origin,provider.origin)
        const response = await fetch(url,{...options,signal:AbortSignal.timeout(15000),redirect:"error",
          headers:{"user-agent":"VibestackTest/1.0","x-vibestack-namespace":run,...options.headers}})
        assert.equal(response.status,expected,id+" "+path)
        return response
      }
      const api = async (...args) => (await request(...args)).json()
      const state = async (run="desk") => (await api("/__control/state",{},200,run)).state
      const initial = await state()
      assert.equal((await api("/health")).service,id)
      const {port} = new URL(provider.origin)
      const loopback = await fetch("http://localhost:"+port+"/health",{headers:{origin:"http://localhost:"+port}})
      assert.equal((await loopback.json()).service,id)
      for (const host of ["rebind.invalid:"+port,"localhost:1","127.0.0.2:"+port]) assert.equal(await hostStatus(port,host),403)
      assert.equal(await hostStatus(port,"localhost:"+port),200)
      await api("/__control/requests",{},404)
      await api("/health?key=unsupported",{},400)
      await api("/health",{headers:{"x-goog-api-key":"unsupported"}},400)
      await api("/__control/state?run=other",{},400)
      await api("/__control/state",{},400,"../invalid")
      await exercise({request,api,state})
      assert.deepEqual(await state("other"),initial)
      const before = await state()
      assert.ok(before.requests > 0)
      assert.deepEqual(provider.getState("desk"),before)
      await api("/__control/reset",{method:"POST",headers:{origin:"https://outside.invalid"}},403)
      assert.deepEqual(await state(),before)
      await api("/__control/reset",post({}))
      assert.deepEqual(await state(),initial)
    } finally { await provider.stop() }
  }
  return Object.keys(tests)
}

if (import.meta.main) {
  const passed = await runDataSmoke()
  process.stdout.write("Verified "+passed.length+" data services and "+stations.length+" station streams · "+passed.join(", ")+"\n")
}
