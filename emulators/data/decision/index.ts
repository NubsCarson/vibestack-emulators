import { createHash } from "node:crypto"
import { asRecord, createCannedMatcher, sendJson, UnmatchedCannedRequestError } from "vibestack/emulate"
import { createFixtureServer } from "../fixture-server.ts"

const jev = "/v1/systemone"
const clef = "/client/v4/accounts/acct-1/ai/run/@cf/cloudflare/"
const images = new Set([
  "iVBORw0KGgo=",
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
])

const SAMPLE_ANSWERS = {
  should_reply: { type: "noul", noul: 0.88 },
  route: {
    type: "choice",
    choice: "reply",
    probabilities: { reply: 0.9, ignore: 0.05, escalate: 0.05 },
    confidence: 0.87,
  },
  urgency: {
    type: "score",
    score: 2,
    legend: { "0": "low urgency", "1": "medium urgency", "2": "high urgency" },
    probabilities: { "0": 0.05, "1": 0.15, "2": 0.8 },
    confidence: 0.81,
  },
}

const SAMPLE_USAGE = {
  input_tokens: 120,
  output_tokens: 18,
}

function imageFixture(value:unknown) {
  const image = asRecord(value)
  return image?.content_type === "image/png" && typeof image.base64 === "string" && images.has(image.base64)
}

function validImages(isJev:boolean, body:Record<string,unknown>, beta:string|undefined) {
  if (!isJev) return body.assets === undefined && beta === undefined && (body.images === undefined ||
    (Array.isArray(body.images) && body.images.length >= 1 && body.images.length <= 2 && body.images.every(imageFixture)))
  if (body.images !== undefined) return false
  if (body.assets === undefined) return beta === undefined
  const assets = asRecord(body.assets)
  if (beta !== "true" || !assets || Object.keys(assets).length !== 1) return false
  const [item] = Object.values(assets)
  if (typeof item === "string") return item.startsWith("data:image/png;base64,") && images.has(item.slice(22))
  const image = asRecord(item)
  return image?.type === "image" && image.format === "png" && typeof image.data_base64 === "string" && images.has(image.data_base64)
}

function fixture(state: Record<string,unknown>, questions:Record<string,unknown>) {
  if (Object.keys(questions).length === 3 && asRecord(questions.should_reply)?.type === "noul" &&
      asRecord(questions.route)?.type === "choice" && asRecord(questions.urgency)?.type === "score" &&
      (state.text === "Route this ticket." || state.message === "Hey agent, check this screenshot.")) {
    return { answers:SAMPLE_ANSWERS,usage:SAMPLE_USAGE }
  }
  if (Object.keys(questions).length !== 1) return undefined
  const answers = createCannedMatcher<{ prompt: unknown; questions: Record<string, unknown> }, Record<string, unknown>>({
    name: "Routing decisions",
    strict: true,
    rules: [
      {
        match: ({ prompt, questions }) => prompt === "Set a 5 minute timer" && asRecord(questions.route)?.type === "choice",
        respond: {
          answers: { route: { type: "choice", choice: "tools", probabilities: { tools: 0.94, chat: 0.06 }, confidence: 0.94 } },
          usage: { input_tokens: 420, output_tokens: 0 },
        },
      },
      {
        match: ({ prompt, questions }) => prompt === "Check screen" && asRecord(questions.urgent)?.type === "noul",
        respond: {
          answers: { urgent: { type: "noul", noul: 0.91 } },
          usage: { input_tokens: 310, output_tokens: 0 },
        },
      },
    ],
  });
  try {
    return answers.match({prompt:state.prompt,questions})
  } catch (error) {
    if (error instanceof UnmatchedCannedRequestError) return undefined
    throw error
  }
}

const words = (value:unknown):string[] => typeof value === "string" ? value.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 2)
  : Array.isArray(value) || asRecord(value) ? Object.values(value as object).flatMap(words) : []

function labels(criteria:unknown):[string,string][] | undefined {
  const entries = Array.isArray(criteria) ? criteria.map((label,index) => [String(index),label] as const)
    : Object.entries(asRecord(criteria) ?? {})
  const named = entries.filter((entry):entry is [string,string] => typeof entry[1] === "string")
  return named.length >= 2 && named.length === entries.length ? named : undefined
}

function ranked(options:[string,string][], said:ReadonlySet<string>, seed:number) {
  const scores = options.map(([key,label],index) =>
    words(key+" "+label).filter(w => said.has(w)).length * options.length + (seed + index) % options.length)
  const winner = scores.indexOf(Math.max(...scores))
  const confidence = Math.round(55 + seed % 40) / 100
  const rest = Math.floor((1 - confidence) / (options.length - 1) * 100) / 100
  const probabilities = Object.fromEntries(options.map(([key],index) => [key,index === winner ? confidence : rest]))
  return {key:options[winner][0],probabilities,confidence}
}

export function decisionAnswers(state:Record<string,unknown>, questions:Record<string,unknown>) {
  const said = new Set(words(state))
  const answers:Record<string,unknown> = {}
  for (const [name,raw] of Object.entries(questions)) {
    const question = asRecord(raw)
    const seed = createHash("sha256").update(JSON.stringify([state,name,question])).digest().readUInt32LE(0)
    const options = labels(question?.criteria)
    if (question?.type === "noul") answers[name] = {type:"noul",noul:Math.round(5 + seed % 91) / 100}
    else if (question?.type === "choice" && options) {
      const {key,probabilities,confidence} = ranked(options,said,seed)
      answers[name] = {type:"choice",choice:key,probabilities,confidence}
    } else if (question?.type === "score" && options && Array.isArray(question.criteria)) {
      const {key,probabilities,confidence} = ranked(options,said,seed)
      answers[name] = {type:"score",score:Number(key),legend:Object.fromEntries(options),probabilities,confidence}
    } else return undefined
  }
  return Object.keys(answers).length ? {answers,usage:{input_tokens:Math.ceil(JSON.stringify([state,questions]).length / 4),output_tokens:0}} : undefined
}

export function createDecisionServer({port}:{port:number}) {
  return createFixtureServer({
    options:{host:"127.0.0.1",port,maxBodyBytes:16384},
    createInitial:()=>({accepted:0}),
    onRequest(req,res,ctx) {
      const {pathname,method,headers} = req
      const host = "127.0.0.1:"+res.socket?.localPort
      if (headers.host !== host || (headers.origin !== undefined && headers.origin !== "http://"+host) ||
          headers["sec-fetch-site"] === "cross-site" || headers.cookie !== undefined || req.url.search ||
          ["x-api-key","x-goog-api-key","proxy-authorization"].some(name => headers[name] !== undefined))
        return sendJson(res,403,{error:"Local fixtures only"})
      if (pathname === "/health" && method === "GET") return sendJson(res,200,{ok:true,service:"jev"})
      const isJev = pathname === jev
      const selector = pathname.slice(clef.length)
      if (!isJev && !(pathname.startsWith(clef) && /^clef-(?:2|flash|omni)$/.test(selector)))
        return sendJson(res,404,{error:"unknown endpoint"})
      if (method !== "POST") return sendJson(res,405,{error:"expected POST"})
      if (headers.authorization !== (isJev ? "Bearer jev-key" : "Bearer cf-tok"))
        return sendJson(res,401,{error:"Use the simulation marker"})
      const body = asRecord(req.body)
      const state = asRecord(body?.state)
      const questions = asRecord(body?.questions)
      const model = body?.model
      if (headers["content-type"] !== "application/json" || !body || !state || !questions || typeof model !== "string" ||
          (isJev ? !/^jev-(?:2|latest)$/.test(model) : model !== selector) ||
          !validImages(isJev,body,headers["typesafe-danger-zone-images"]))
        return sendJson(res,400,{error:"invalid decision request"})
      const answer = fixture(state,questions) ?? decisionAnswers(state,questions)
      if (!answer) return sendJson(res,400,{error:"invalid decision request"})
      const result = {model,...answer}
      ctx.getState().accepted += 1
      sendJson(res,200,isJev ? result : {success:true,result,errors:[],messages:[]})
    }
  })
}
