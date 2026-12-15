// spec/index.md, "Story: Find and select"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"

const source = readFileSync(new URL("../research/x-profile-dom.json",import.meta.url))
const {url,at,method,viewport,fnv1a,ns,leaf} = JSON.parse(source)
const serialize = value => JSON.stringify(value,(_,v) => v && typeof v === "object" && !Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map(k => [k,v[k]])) : v)
const observed = Array.from(serialize({ns,leaf})).reduce((v,k) => Math.imul(v^k.charCodeAt(0),16777619)>>>0,2166136261).toString(16)
assert.equal(observed,fnv1a)
assert.equal(fnv1a,"18a9a202")
assert.equal(url,"https://x.com/NASA")
assert.deepEqual(viewport,[1728,941])
assert.equal(ns.length,154)
assert.equal(Object.keys(leaf).length,29)

const graph = ns.map(([parent,tag,ordinal],i) => {
  assert.ok(Number.isInteger(parent) && parent >= -1 && parent < i && (parent === -1) === (i === 0))
  assert.ok(Number.isInteger(ordinal) && ordinal >= 0)
  assert.match(tag,/^(?:html|body|header|main|nav|div|section|article|form|a|span|button|input)$/)
  return {parent,tag,ordinal}
})
const hashes = createHash("sha256").update(source).digest("hex")
assert.equal(hashes,"517f174d55e1f114ecdaa1ed2e17692dd01da4178bad76092caeb870f62b8a63")
export const visibleSample = {url,at,method,viewport,sha256:hashes,nodes:ns.length}
export const controls = Object.entries(leaf).map(([name,[id,attrs,classes]]) => {
  const path = []
  for (let i=id;i>=0;i=graph[i].parent) path.push({tag:graph[i].tag,ordinal:graph[i].ordinal})
  assert.equal(path.at(-1)?.tag,"html")
  const tab = /^tab[0-3]$/.test(name)
  const selector = tab ? '[data-testid="ScrollSnap-List"] > div:nth-child('+(Number(name.at(-1))+1)+') > a[role=tab]' :
    '[data-testid="'+name+'"]'
  return {name,selector,id,path,attributes:{...attrs,...(!tab && {"data-testid":name}),...(classes && {class:classes})}}
})

export function readPaths(probes) {
  return probes.map(({name,selector,attributes}) => {
    const el = [...document.querySelectorAll(selector)].find(e => e.getBoundingClientRect().width && e.getBoundingClientRect().height && e.checkVisibility({visibilityProperty:true}))
    const path = []
    for (let node=el;node;node=node.parentElement)
      path.push({tag:node.localName,ordinal:node.parentElement ? [...node.parentElement.children].indexOf(node) : 0})
    return {name,selector,path,attributes:Object.fromEntries(Object.keys(attributes).map(k => [k,el?.getAttribute(k) ?? null]))}
  })
}

export function comparePaths(measured) {
  assert.equal(measured.length,controls.length)
  const checks = controls.map(({name,selector,path,attributes},i) => {
    const entry = measured[i]
    assert.equal(name,entry.name)
    assert.equal(selector,entry.selector)
    const tags = path.length === entry.path.length && path.every((node,j) => node.tag === entry.path[j].tag)
    const ordinal = tags && path.every((node,j) => node.ordinal === entry.path[j].ordinal)
    const fields = Object.keys(attributes).filter(key => attributes[key] !== entry.attributes[key])
    return {name,selector,tags,ordinal,fields,expected:{path,attributes},actual:entry}
  })
  const tags = checks.filter(c => c.tags).length
  const ordinal = checks.filter(c => c.ordinal).length
  const attributes = checks.filter(c => !c.fields.length).length
  return {sample:visibleSample,tags,ordinal,attributes,checks}
}

export async function inspectProfile(page) {
  const original = page.viewport()
  try {
    await page.setViewport({width:viewport[0],height:viewport[1],deviceScaleFactor:1})
    return comparePaths(await page.evaluate(readPaths,controls))
  } finally {
    await page.setViewport(original)
  }
}
