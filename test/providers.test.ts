// spec/index.md, "Story: Enter a simulation"
import { test, expect } from "vitest"
import { startProvider } from "../emulators/providers.ts"

test.each(["google","grocery","rides","cartesia","google-places","openai","cerebras","cloudflare-ai"])(
  "start %s, use a synthetic API and reset its namespace", async id => {
    const adapter = await startProvider(id)
    try {
      expect(adapter.origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
      const call = (path: string, data?: object, ns = "desk") => fetch(adapter.origin + path,{
        redirect:"manual", method:data ? "POST" : "GET",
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
      }
      expect(adapter.getState("desk")).not.toEqual(before)
      expect(adapter.getState("other")).toEqual(before)
      expect((await call("/__control/reset",{})).status).toBe(200)
      expect(adapter.getState("desk")).toEqual(before)
    } finally { await adapter.stop() }
  },30000)

