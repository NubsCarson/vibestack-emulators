import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { get, request as httpRequest } from "node:http"
import { startProvider } from "../emulators/providers.vibe"
import { dataServices } from "../emulators/data/index.vibe"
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
  const player = {origin:"https://player.example","sec-fetch-site":"cross-site"}
  const shared = await request(path,{headers:{...player,range:"bytes=0-43"}},206)
  assert.equal(shared.headers.get("access-control-allow-origin"),"*")
  assert.equal(shared.headers.get("cross-origin-resource-policy"),"cross-origin")
  assert.match(shared.headers.get("access-control-expose-headers"),/Content-Range/)
  assert.deepEqual(Buffer.from(await shared.arrayBuffer()),full.subarray(0,44))
  assert.equal((await request(path,{method:"HEAD",headers:player})).headers.get("access-control-allow-origin"),"*")
  for (let index = 0; index < 65; index++) await (await request(path,{headers:{...player,range:"bytes=0-43"}},206,"page"+index)).arrayBuffer()
  assert.deepEqual((await state("page0")).played,[])
  await (await request(path,range("0-43"),206,"after")).arrayBuffer()
  assert.deepEqual((await state("after")).played,["news"])
  for (const [target,method] of [[path,"POST"],["/__control/state","GET"],["/__control/reset","POST"]]) {
    const refused = await request(target,{method,headers:player},403)
    assert.equal(refused.headers.get("cross-origin-resource-policy"),"same-origin")
    await refused.body?.cancel()
  }
  const origin = new URL(await (await request("/health")).url).origin
  const hosted = await new Promise((resolve,reject) => httpRequest(origin+path,{headers:{host:"stream.example","user-agent":"VibestackTest/1.0"}},
    response => { response.resume(); resolve(response.statusCode) }).on("error",reject).end())
  assert.equal(hosted,403)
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

async function redis({api:raw,state}) {
  const api = (path,options={},...rest) => raw(path,{...options,headers:{authorization:"Bearer sim-redis-token",...options.headers}},...rest)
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
  assert.deepEqual(await api("/",keyed("live-token",["SET","refused","1"]),401),{error:"Unauthorized"})
  assert.deepEqual(await raw("/",post(["SET","refused","1"]),401),{error:"Unauthorized"})
  assert.equal(await command("EXISTS","refused"),0)
  await api("/pipeline",post([["SET","denied","x"],["EVAL","unused"]]),400)
  assert.equal(await command("EXISTS","denied"),0)
  const fixed = 'local r = redis.call("INCRBY", KEYS[1], ARGV[2])\nif r == tonumber(ARGV[2]) then\n  redis.call("PEXPIRE", KEYS[1], ARGV[1])\nend\nreturn r'
  assert.equal(await command("EVAL",fixed,1,"limit",60000,1),1)
  assert.equal(await command("EVAL",fixed,"1","limit","60000","2"),3)
  const expiry = await command("PTTL","limit")
  assert.ok(expiry > 0 && expiry <= 60000)
  const sha = createHash("sha1").update(fixed).digest("hex")
  assert.equal(await command("EVALSHA",sha,1,"limit",60000,1),4)
  assert.equal(await command("SCRIPT","LOAD",fixed),sha)
  assert.deepEqual(await command("SCRIPT","EXISTS",sha,"f".repeat(40)),[1,0])
  const missing = await api("/pipeline",post([["EVALSHA","f".repeat(40),0],["EVALSHA",sha,1,"limit",60000,1]]))
  assert.match(missing[0].error,/^NOSCRIPT /)
  assert.equal(missing[1].result,5)
  assert.match((await api("/",post(["EVALSHA","f".repeat(40),0]),400)).error,/^NOSCRIPT /)
  const bucket = [
    'local bucket = redis.call("HMGET", KEYS[1], "tokens")',
    'local tokens = tonumber(bucket[1]) or tonumber(ARGV[1])',
    'if tokens <= 0 then return {-1, 0} end',
    'redis.call("HSET", KEYS[1], "tokens", tokens - 1)',
    'redis.call("PEXPIRE", KEYS[1], 1000)',
    'return {tokens - 1, redis.call("PTTL", KEYS[1]) > 0 and 1 or 0}',
  ].join("\n")
  for (const expected of [[1,1],[0,1],[-1,0]]) assert.deepEqual(await command("EVAL",bucket,1,"bucket",2),expected)
  const keys = "local out = {}\nfor i, key in ipairs(KEYS) do out[i] = key .. '=' .. tostring(redis.call('GET', key)) end\nreturn out"
  assert.equal(await command("SET","ro","v"),"OK")
  assert.deepEqual(await command("EVAL_RO",keys,2,"ro","none"),["ro=v","none=false"])
  assert.match((await api("/",post(["EVAL_RO",'return redis.call("SET", KEYS[1], "x")',1,"ro"]),400)).error,/^ERR Write commands are not allowed/)
  assert.equal(await command("GET","ro"),"v")
  assert.match((await api("/",post(["INCR","ro"]),400)).error,/^ERR value is not an integer/)
  assert.equal(await command("EVAL",'local r = redis.pcall("INCR", KEYS[1])\nif type(r) == "table" and r.err then return "caught" end\nreturn r',1,"ro"),"caught")
  assert.equal(await command("EVAL","return redis.call('SET', KEYS[1], ARGV[1])",1,"status","x"),"OK")
  assert.match((await api("/",post(["EVAL","return 1",2,"only-one"]),400)).error,/^ERR Number of keys/)
  const spent = (await state()).commands
  for (const script of ['os.execute("true")',"while true do end","local f = function() end","return loadstring('x')()","x = 1"]) {
    assert.match((await api("/",post(["EVAL",script,0]),400)).error,/^ERR Unsupported script/)
  }
  await api("/pipeline",post([["SET","denied","x"],["EVAL","return io.open('x')",0]]),400)
  assert.equal(await command("EXISTS","denied"),0)
  assert.equal((await state()).commands,spent+1)
  assert.match((await api("/",post(["EVAL","local n = 0\nfor i = 1, 1e9 do n = n + 1 end\nreturn n",0]),400)).error,/step budget/)
  for (const script of ["for i = 1, 1e15 do end\nreturn 1","local t = {1}\nfor i = 1, 1e9 do for _, v in ipairs(t) do end end\nreturn 1"])
    assert.match((await api("/",post(["EVAL",script,0]),400)).error,/step budget/)
  assert.match((await api("/",post(["EVAL","for i = 2, 1, 0 do end\nreturn 1",0]),400)).error,/^ERR user_script: 'for' step is zero/)
  assert.equal((await command("EVAL","local s = 'xxxxxxxxxxxxxxxx'\nfor i = 1, 14 do s = s .. s end\nreturn #s",0)),262144)
  assert.match((await api("/",post(["EVAL","local s = 'xxxxxxxxxxxxxxxx'\nfor i = 1, 24 do s = s .. s end\nreturn s",0]),400)).error,/string length exceeds/)
  assert.match((await api("/",post(["EVAL","local s = 'x'\nlocal t = {}\nfor i = 1, 9 do s = s .. s end\nfor i = 1, 600 do t[i] = s end\nreturn t",0]),400)).error,/string length exceeds/)
  assert.equal(await command("SCRIPT","FLUSH"),"OK")
  await api("/",post(["EVALSHA",sha,1,"limit",60000,1]),400)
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

async function nominatim({request,api}) {
  const path = "/search?format=jsonv2&addressdetails=1&q=San+Francisco,+CA"
  await api(path,{headers:{"user-agent":"curl"}},403)
  const [sf] = await api(path)
  assert.deepEqual((await api(path)).map(place => place.place_id),[2])
  assert.deepEqual([sf.osm_type,sf.osm_id,sf.category,sf.type,sf.addresstype,sf.place_rank],["relation",111968,"boundary","administrative","city",16])
  assert.deepEqual(sf.boundingbox,["37.6403143","37.9298443","-123.1738249","-122.2817799"])
  assert.match(sf.licence,/OpenStreetMap/)
  assert.equal(sf.extratags,undefined)
  assert.equal((await api(path+"&extratags=1"))[0].extratags.wikidata,"Q62")
  const plain = (await api("/search?format=json&q=San+Francisco"))
  assert.deepEqual(plain.map(place => [place.osm_id,place.class,place.category,place.address]),[[111968,"boundary",undefined,undefined],[13512345,"boundary",undefined,undefined]])
  assert.equal((await api("/search?q=London+UK&addressdetails=1"))[0].address.country_code,"gb")
  assert.deepEqual(await api("/search?q=Unknown"),[])
  const reverse = "/reverse?format=jsonv2&lat=37.78&lon=-122.42"
  await api(reverse,{headers:{"user-agent":"curl"}},403)
  for (const [zoom,id] of [[18,111968],[10,111968],[5,165475],[3,148838]]) {
    const found = await api(reverse+"&zoom="+zoom)
    assert.equal(found.osm_id,id)
    assert.equal(found.address.country_code,"us")
  }
  assert.equal((await api(reverse+"&addressdetails=0")).address,undefined)
  assert.deepEqual(await api("/reverse?lat=0&lon=0"),{error:"Unable to geocode"})
  assert.equal((await api("/reverse?lat=95&lon=0",{},400)).error.code,400)
  await api("/reverse?lon=0",{},400)
  const geo = await api("/reverse?format=geojson&lat=51.5&lon=-0.12&zoom=10")
  assert.equal(geo.type,"FeatureCollection")
  assert.deepEqual([geo.features[0].properties.osm_id,geo.features[0].geometry.coordinates],[65606,[-0.1276474,51.5073219]])
  assert.equal(geo.features[0].bbox.length,4)
  assert.deepEqual([geo.features[0].properties.category,geo.features[0].properties.class],["boundary",undefined])
  const lookup = await api("/lookup?osm_ids=R65606,N1,r111968,bogus")
  assert.deepEqual(lookup.map(place => [place.osm_type,place.osm_id,place.address]),[["relation",65606,undefined],["relation",111968,undefined]])
  assert.equal((await api("/lookup?addressdetails=1&osm_ids=R62149"))[0].address.country,"United Kingdom")
  await api("/lookup?osm_ids=bogus",{},400)
  await api("/lookup?osm_ids="+Array.from({length:51},(_,i) => "N"+i).join(","),{},400)
  await api("/search?format=xml&q=London",{},400)
  await api("/weatherapi/locationforecast/2.0/compact",{},404)
  const [cafe] = await api("/nominatim/search?format=jsonv2&extratags=1&addressdetails=1&q=coffee+shop+Alderbrook")
  assert.deepEqual([cafe.osm_type,cafe.category,cafe.type,cafe.address.road,cafe.address.house_number],["node","amenity","cafe","Lantern Avenue","201"])
  assert.ok(cafe.extratags.phone && cafe.extratags.website && cafe.extratags.opening_hours)
  assert.deepEqual((await api("/nominatim/search?q=201+Lantern+Avenue&layer=address")).map(row => [row.category,row.type]),[["building","house"]])
  assert.deepEqual(await api("/nominatim/search?q=coffee&viewbox=-0.2,51.4,0,51.6&bounded=1"),[])
  assert.equal((await api("/nominatim/reverse?zoom=18&lat="+cafe.lat+"&lon="+cafe.lon)).osm_id,cafe.osm_id)
  assert.equal((await api("/nominatim/reverse?zoom=17&lat="+cafe.lat+"&lon="+cafe.lon)).category,"highway")
  assert.equal((await api("/nominatim/lookup?osm_ids=N"+cafe.osm_id))[0].name,"Lantern Coffee")
  assert.equal(await (await request("/osm/nominatim/status")).text(),"OK")
  assert.equal((await api("/route",post({points:[[-120.108,36.893],[-120.092,36.906]],profile:"foot"}))).paths.length,1)
  assert.equal((await api("/osm/route?key=local-routing-key",post({points:[[-120.108,36.893],[-120.092,36.906]],profile:"bike"}))).paths.length,1)
  await api("/search?key=local-routing-key&q=London",{},400)
}

async function graphhopper({api}) {
  const trip = {points:[[-120.108,36.893],[-120.092,36.906]],points_encoded:false}
  const [car] = (await api("/graphhopper/route",post({...trip,profile:"car"}))).paths
  assert.ok(car.distance > 2000 && car.time > 0)
  assert.deepEqual(car.points.coordinates[0],[-120.108,36.8925])
  assert.equal(car.instructions.at(-1).sign,4)
  const walks = (await api("/route",post({...trip,profile:"foot",algorithm:"alternative_route","alternative_route.max_paths":3}))).paths
  assert.equal(walks.length,3)
  assert.ok(walks[0].time > car.time)
  const bike = await api("/route?point=36.893,-120.108&point=36.906,-120.092&profile=bike&instructions=false")
  assert.equal(typeof bike.paths[0].points,"string")
  assert.equal(bike.paths[0].instructions,undefined)
  assert.match((await api("/route",post({...trip,profile:"truck"}),400)).message,/profile 'truck' does not exist/)
  assert.equal((await api("/route",post({points:[[-0.1,51.5],[-120.092,36.906]],profile:"car"}),400)).hints[0].details,"com.graphhopper.util.exceptions.PointOutOfBoundsException")
  assert.deepEqual((await api("/info")).profiles.map(one => one.name),["car","bike","foot"])
  assert.deepEqual(await api("/graphhopper/route?key=local-routing-key",post({...trip,profile:"car"})),await api("/graphhopper/route",post({...trip,profile:"car"})))
  assert.deepEqual((await api("/info?key=")).bbox,(await api("/info")).bbox)
  const live = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d"
  assert.match((await api("/graphhopper/route?key="+live,post({...trip,profile:"car"}),401)).message,/^Wrong credentials/)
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

async function maps({request:send,api:bare}) {
  const request = (path,options={},...rest) => send(path,{...options,headers:{"x-goog-api-key":"sim-google-maps-key",...options.headers}},...rest)
  const api = async (...args) => (await request(...args)).json()
  const live = "AIzaSy"+"0".repeat(33)
  const places = "/places.googleapis.com/v1/places"
  const missing = await bare(places+":searchText",{...post({textQuery:"coffee"}),headers:{"content-type":"application/json","x-goog-fieldmask":"places.id"}},403)
  assert.deepEqual(missing.error,{code:403,message:"The request is missing a valid API key.",status:"PERMISSION_DENIED"})
  assert.equal((await bare("/routes.googleapis.com/directions/v2:computeRoutes",post({}),403)).error.status,"PERMISSION_DENIED")
  assert.equal((await bare("/maps.googleapis.com/maps/api/geocode/json?address=Market")).status,"REQUEST_DENIED")
  const center = {latitude:38.9072,longitude:-77.0369}
  const query = post({textQuery:"Starbucks",rankPreference:"DISTANCE",locationBias:{circle:{center}}})
  query.headers["x-goog-fieldmask"] = "places.id,places.displayName"
  const ranked = await api(places+":searchText",query)
  assert.equal(ranked.places[0].id,"qa-starbucks-16th-k")
  assert.deepEqual(Object.keys(ranked.places[0]).sort(),["displayName","id"])
  const place = await api(places+"/"+ranked.places[0].id)
  assert.equal(place.displayName.text,"Starbucks")
  assert.equal(place.businessStatus,"OPERATIONAL")
  assert.equal((await api(places+"/unknown",{},404)).error.status,"NOT_FOUND")
  assert.equal((await api(places+"/bad!id",{},400)).error.status,"INVALID_ARGUMENT")
  const open = await api(places+"/qa-starbucks-dupont")
  assert.equal(open.websiteUri,"https://www.starbucks.com/")
  assert.equal(open.regularOpeningHours.weekdayDescriptions.length,7)
  assert.equal(open.currentOpeningHours.periods.length,7)
  assert.equal(typeof open.currentOpeningHours.openNow,"boolean")
  assert.ok(open.currentOpeningHours.periods.every(period => period.open.date.year >= 2026 && period.close.hour === 21))
  assert.deepEqual(await api(places+"/qa-starbucks-dupont",{headers:{"x-goog-fieldmask":"displayName.text,websiteUri"}}),
    {displayName:{text:"Starbucks"},websiteUri:"https://www.starbucks.com/"})
  const nearby = post({locationRestriction:{circle:{center,radius:250}},maxResultCount:2})
  assert.equal((await api(places+":searchNearby",nearby)).places.length,2)
  await api(places+":searchNearby",post({}),400)
  for (const bad of [{radius:0},{radius:50001},{radius:250,count:21}]) {
    const asked = post({locationRestriction:{circle:{center,radius:bad.radius}},maxResultCount:bad.count ?? 2})
    assert.equal((await api(places+":searchNearby",asked,400)).error.status,"INVALID_ARGUMENT")
  }
  const geocode = "/maps.googleapis.com/maps/api/geocode/json"
  assert.equal((await api(geocode+"?address=Market")).results[0].place_id,"qa-1-market-st-sf")
  assert.equal((await api(geocode+"?latlng=38.9071,-77.0368")).status,"OK")
  assert.deepEqual(await api(geocode+"?address=Market&key=sim-google-maps-key"),await api(geocode+"?address=Market"))
  assert.deepEqual(await api(places+"/"+place.id,{headers:{"x-goog-api-key":"sim-google-maps-key"}}),place)
  assert.deepEqual(await api(geocode+"?address=Market&key="+live),{error_message:"The provided API key is invalid. ",results:[],status:"REQUEST_DENIED"})
  assert.equal((await api(places+"/"+place.id,{headers:{"x-goog-api-key":live}},400)).error.details[0].reason,"API_KEY_INVALID")
  assert.deepEqual(await api(places+"/"+place.id,{headers:{"x-goog-api-key":"any-local-key"}}),place)
  const cafes = post({includedTypes:["cafe"],locationRestriction:{circle:{center,radius:400}}})
  cafes.headers["x-goog-fieldmask"] = "places.id,places.types,places.priceLevel"
  const found = (await api(places+":searchNearby",cafes)).places
  assert.ok(found.some(one => one.id.startsWith("qa-")) && found.some(one => one.id.startsWith("venue_")))
  const venue = found.find(one => one.id.startsWith("venue_"))
  assert.ok(venue.types.includes("cafe") && venue.priceLevel)
  assert.equal((await api(places+"/"+venue.id,{headers:{"x-goog-fieldmask":"priceLevel"}})).priceLevel,venue.priceLevel)
  const route = "/routes.googleapis.com/directions/v2:computeRoutes"
  const payload = {origin:{location:{latLng:center}},destination:{location:{latLng:place.location}}}
  const masked = (body,mask = "*") => ({...post(body),headers:{"content-type":"application/json","x-goog-fieldmask":mask}})
  const directions = (await api(route,masked(payload))).routes[0]
  assert.ok(directions.distanceMeters > 0)
  assert.equal(directions.legs[0].steps.length,2)
  assert.ok(directions.polyline.encodedPolyline.length)
  assert.deepEqual(directions.routeLabels,["DEFAULT_ROUTE"])
  const [depart,turn] = directions.legs[0].steps.map(step => step.navigationInstruction)
  assert.match(depart.instructions,/^Head (north|south) on \w+ St$/)
  assert.match(turn.instructions,/^Turn (left|right) onto \w+ Ave$/)
  assert.equal(depart.maneuver,"DEPART")
  const elsewhere = (await api(route,masked({...payload,origin:{placeId:"qa-1-market-st-sf"}}))).routes[0]
  assert.ok(elsewhere.distanceMeters > 3_000_000)
  assert.notEqual(elsewhere.legs[0].steps[0].navigationInstruction.instructions,depart.instructions)
  assert.equal((await api(route,post(payload),400)).error.status,"INVALID_ARGUMENT")
  assert.deepEqual(await api(route,masked(payload,"routes.distanceMeters,routes.duration")),{routes:[{distanceMeters:directions.distanceMeters,duration:directions.duration}]})
  assert.deepEqual(await api(route+"?fields=routes.distanceMeters",post(payload)),{routes:[{distanceMeters:directions.distanceMeters}]})
  const alternatives = (await api(route,masked({...payload,computeAlternativeRoutes:true},"routes.routeLabels,routes.polyline"))).routes
  assert.deepEqual(alternatives.map(one => one.routeLabels[0]),["DEFAULT_ROUTE","DEFAULT_ROUTE_ALTERNATE","DEFAULT_ROUTE_ALTERNATE"])
  assert.equal(new Set(alternatives.map(one => one.polyline.encodedPolyline)).size,3)
  const transit = (await api(route,masked({...payload,travelMode:"TRANSIT",departureTime:"2026-12-14T15:00:00Z"}))).routes[0].legs[0].steps
  assert.deepEqual(transit.map(step => step.travelMode),["WALK","TRANSIT","WALK"])
  const ride = transit[1].transitDetails
  assert.equal(ride.transitLine.vehicle.type,"BUS")
  assert.ok(ride.stopDetails.departureTime >= "2026-12-14T15:00:00Z" && ride.stopDetails.arrivalTime > ride.stopDetails.departureTime)
  assert.ok(ride.stopDetails.departureStop.name && ride.stopDetails.arrivalStop.location.latLng)
  const line = (await api(route,masked({...payload,polylineEncoding:"GEO_JSON_LINESTRING"},"routes.polyline"))).routes[0].polyline
  assert.deepEqual(line.geoJsonLinestring.coordinates[0],[center.longitude,center.latitude])
  for (const body of [{},{...payload,travelMode:"TELEPORT"},{...payload,travelMode:"WALK",routingPreference:"TRAFFIC_AWARE"},
    {...payload,origin:{placeId:"unknown"}},{...payload,computeAlternativeRoutes:true,intermediates:[{location:{latLng:center}}]}]) {
    assert.equal((await api(route,masked(body),400)).error.status,"INVALID_ARGUMENT")
  }
  const tiles = "/tile.googleapis.com/v1/"
  const session = await api(tiles+"createSession",post({}))
  const tile = tiles+"2dtiles/11/12/14"
  await api(tile,{},401)
  const png = await request(tile+"?session="+session.session)
  assert.equal(png.headers.get("content-type"),"image/png")
  assert.match(png.headers.get("cache-control"),/^public, max-age=\d+$/)
  assert.match(png.headers.get("etag"),/^"[\w-]+"$/)
  const cached = await request(tile+"?session="+session.session,{headers:{"if-none-match":png.headers.get("etag")}},304)
  assert.equal((await cached.arrayBuffer()).byteLength,0)
  const bytes = Buffer.from(await png.arrayBuffer())
  assert.equal(bytes.toString("hex",0,8),"89504e470d0a1a0a")
  assert.equal(bytes.readUInt32BE(16),session.tileWidth)
  assert.equal(bytes.readUInt32BE(20),session.tileHeight)
  const image = async path => Buffer.from(await (await request(tiles+"2dtiles/"+path+"?session="+session.session)).arrayBuffer())
  assert.deepEqual(await image("11/12/14"),bytes)
  assert.equal(new Set([bytes,await image("11/13/14"),await image("11/12/15"),await image("0/0/0")].map(one => one.toString("hex"))).size,4)
  assert.equal((await api(tiles+"2dtiles/2/4/0?session="+session.session,{},400)).error.status,"INVALID_ARGUMENT")
  const viewport = "/tile.googleapis.com/tile/v1/viewport?zoom=6&north=15&south=-15&east=20&west=-18"
  await api(viewport,{},401)
  const view = await api(viewport+"&session="+session.session)
  assert.deepEqual(view.maxZoomRects,[{maxZoom:21,north:15,south:-15,east:20,west:-18}])
  assert.ok(view.copyright)
  await api(viewport.replace("north=15","north=-20")+"&session="+session.session,{},400)
  await api("/tile.googleapis.com/tile/v1/viewport?session="+session.session,{},400)
}

const tests = {radio,"connectivity-check":connectivity,"redis-rest":redis,"open-meteo":openMeteo,nominatim,met,"google-maps":maps,discovery:discoveryService,graphhopper}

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
