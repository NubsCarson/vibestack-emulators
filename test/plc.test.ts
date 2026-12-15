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
    const feed = "/xrpc/app.bsky.feed.getAuthorFeed?actor="
    const thread = "/xrpc/app.bsky.feed.getPostThread?uri="
    const posts = feed+did+"&filter=posts_no_replies"
    const roots = await call(posts+"&limit=20")
    expect(roots.feed).toHaveLength(2)
    expect(roots.feed[0]).not.toHaveProperty("reply")
    const root = roots.feed[0].post
    expect(root).toMatchObject({uri:"at://"+did+"/app.bsky.feed.post/3mg5j45h42225",cid:expect.stringMatching(/^bafyre[a-z2-7]{53}$/),
      author:{did,handle,labels:[]},record:{$type:"app.bsky.feed.post",text:expect.stringMatching(/seed swap/),createdAt:root.indexedAt},replyCount:1})
    expect(root.author).not.toHaveProperty("pds")
    expect(root.record).not.toHaveProperty("reply")
    const first = await call(feed+handle.toUpperCase()+"&filter=posts_no_replies&limit=1")
    expect(first).toEqual({feed:[roots.feed[0]],cursor:expect.any(String)})
    expect(await call(posts+"&cursor="+first.cursor)).toEqual({feed:[roots.feed[1]]})
    await call(posts+"&cursor="+first.cursor,400,undefined,"other")
    await call(feed+did+"&cursor="+first.cursor,400)
    const all = await call(feed+did)
    expect(all.feed).toHaveLength(3)
    const reply = all.feed[0].post
    expect(all.feed[0].reply).toEqual({root,parent:root})
    const ref = {uri:root.uri,cid:root.cid}
    expect(reply.record.reply).toEqual({root:ref,parent:ref})
    for (const filter of ["posts_and_author_threads","posts_and_replies_only","posts_with_replies"]) {
      expect(await call(feed+did+"&includePins=true&limit=100&filter="+filter)).toEqual(all)
    }
    for (const filter of ["posts_with_media","posts_with_video"]) expect(await call(feed+did+"&filter="+filter)).toEqual({feed:[]})
    const main = thread+encodeURIComponent(root.uri)
    const child = thread+encodeURIComponent(reply.uri)
    const type = "app.bsky.feed.defs#threadViewPost"
    const view = await call(main+"&depth=1&parentHeight=0")
    expect(view.thread).toMatchObject({$type:type,post:root,replies:[{$type:type,post:reply}]})
    expect(await call(thread+root.uri.replace(did,handle))).toEqual(view)
    expect(await call(main+"&depth=1000&parentHeight=1000")).toEqual(view)
    expect((await call(main+"&depth=0")).thread.replies).toEqual([])
    expect((await call(child)).thread.parent).toMatchObject({$type:type,post:root})
    expect((await call(child+"&parentHeight=0")).thread).not.toHaveProperty("parent")
    expect(await call(main+"unavailable",400)).toMatchObject({error:"NotFound"})
    for (const bad of [feed,thread,thread+"https://outside.invalid",thread+"at://"+did+"/app.bsky.feed.post/..",feed+"unavailable.example.test",posts+"&limit=0",posts+"&limit=101",
      feed+did+"&filter=unknown",feed+did+"&includePins=1",posts+"&cursor=wrong",main+"&depth=1.5",main+"&depth=1001",main+"&parentHeight=-1"]) {
      expect(await call(bad,400)).toMatchObject({error:"InvalidRequest"})
    }
    for (const read of [main,posts]) {
      await call(read,405,{})
      await call(read,403,undefined,"desk",{origin:"https://outside.invalid"})
    }
    const second = {did:"did:plc:zyxwvutsrqponmlkjihgfedc",handle:"riley.example.test"}
    expect(await call("/"+second.did,404)).toEqual({message:"DID not found"})
    expect(await call(resolver+second.handle,400)).toMatchObject({error:"HandleNotFound"})
    await call(seed,200,second)
    expect(await call(resolver+second.handle)).toEqual({did:second.did})
    const added = await call(feed+second.handle)
    expect(added.feed[0].post.author).toMatchObject(second)
    const addedThread = thread+encodeURIComponent(added.feed[0].post.uri)
    expect((await call(addedThread)).thread.post).toEqual(added.feed[0].post)
    await call(feed+second.did+"&filter=posts_no_replies&cursor="+first.cursor,400)
    await call(feed+second.did,400,undefined,"other")
    expect(await call(addedThread,400,undefined,"other")).toMatchObject({error:"NotFound"})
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
    await call(feed+second.did,400)
    expect(await call(addedThread,400)).toMatchObject({error:"NotFound"})
    expect(await call(feed+did)).toEqual(all)
  } finally {
    await social.close()
    await directory.stop()
  }
})
