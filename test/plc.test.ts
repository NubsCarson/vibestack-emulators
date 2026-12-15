// spec/index.md, "Story: Enter a simulation"
import { expect, test } from "vitest"
import { startSocialEmulator } from "../emulators/gtm/api/social-emulator.ts"
import { startProvider } from "../emulators/providers.ts"

test("resolve a PLC document and follow its local PDS link to the social fixture", async () => {
  const directory = await startProvider("plc")
  const social = await startSocialEmulator(0)
  try {
    const call = async (path:string, status = 200, body?:object, namespace = "desk", extra = {}) => {
      const response = await fetch(directory.origin+path,{
        method:body ? "POST" : "GET",redirect:"error",body:JSON.stringify(body),
        headers:{"content-type":"application/json","x-vibestack-namespace":namespace,...extra}
      })
      expect(response.status,path).toBe(status)
      return response.json()
    }
    const handle = "operator.example.com"
    const resolver = "/xrpc/com.atproto.identity.resolveHandle?handle="
    const { did } = await call(resolver+handle.toUpperCase())
    expect(did).toBe("did:plc:abcdefghijklmnopqrstuvwx")
    const path = "/"+did
    const initial = await call("/"+encodeURIComponent(did))
    expect(initial).toMatchObject({
      id:did,alsoKnownAs:["at://"+handle],
      verificationMethod:[{id:"#atproto",type:"Multikey",controller:did,publicKeyMultibase:expect.stringMatching(/^zDna[a-zA-Z0-9]+$/)}],
      service:[{id:"#atproto_pds",type:"AtprotoPersonalDataServer",serviceEndpoint:directory.origin}]
    })
    const data = await call(path+"/data")
    expect(data).toMatchObject({did,alsoKnownAs:initial.alsoKnownAs,services:{atproto_pds:{endpoint:directory.origin,type:"AtprotoPersonalDataServer"}}})
    expect(data.verificationMethods.atproto).toBe("did:key:"+initial.verificationMethod[0].publicKeyMultibase)
    expect(data.rotationKeys).toHaveLength(1)
    const seed = "/__control/seed"
    await call(seed,200,{did,handle,pds:social.origin})
    const found = await call(path)
    expect(found.service[0].serviceEndpoint).toBe(social.origin)
    const session = await fetch(found.service[0].serviceEndpoint+"/xrpc/com.atproto.server.getSession",{
      redirect:"error",headers:{authorization:"Bearer rehearsal-bluesky"}
    })
    expect(session.status).toBe(200)
    expect(await session.json()).toEqual({did,handle})
    expect(await call(path,200,undefined,"other")).toEqual(initial)
    const second = {did:"did:plc:zyxwvutsrqponmlkjihgfedc",handle:"riley.example.test"}
    expect(await call("/"+second.did,404)).toEqual({message:"DID not found"})
    expect(await call(resolver+second.handle,400)).toMatchObject({error:"HandleNotFound"})
    await call(seed,200,second)
    expect(await call(resolver+second.handle)).toEqual({did:second.did})
    await call(seed,409,{did,handle:second.handle})
    await call(path,405,{})
    await call("/did:plc:not-a-did",400)
    await call(path+"/log",404)
    for (const pds of ["https://outside.invalid","http://127.0.0.1:5555/test","http://sim@localhost:5555","http://localhost:5555?test=1",null]) {
      await call(seed,400,{did,handle,pds})
    }
    await call(seed,400,{did,handle:"invalid.tld"})
    await call(seed,403,second,"desk",{origin:"https://outside.invalid"})
    await call(path,403,undefined,"desk",{origin:"https://outside.invalid"})
    expect(await call(path)).toEqual(found)
    await call("/__control/reset",200,{})
    expect(await call(path)).toEqual(initial)
    await call("/"+second.did,404)
  } finally {
    await social.close()
    await directory.stop()
  }
})
