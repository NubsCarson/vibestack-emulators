import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { isBuiltin } from "node:module"
import { dirname, join, posix, relative, sep } from "node:path"
import ts from "typescript"
import { emitModule } from "vibelang/emit"
import { compilerCommand, findCompiler } from "vibelang/project"

export const href = (from,to) => {
  const path = posix.relative(posix.dirname(from),to)
  return path.startsWith(".") ? path : "./" + path
}

export function rewrite(code,map) {
  let out = "", at = 0
  for (const { fileName, pos } of ts.preProcessFile(code,true,true).importedFiles) {
    const start = code.indexOf(fileName,pos)
    assert.ok(start >= 0 && start <= pos + 1,fileName)
    out += code.slice(at,start) + map(fileName)
    at = start + fileName.length
  }
  return out + code.slice(at)
}

export const bareImports = code => ts.preProcessFile(code,true,true).importedFiles
  .map(({ fileName }) => fileName).filter(name => !name.startsWith(".") && !isBuiltin(name))

export const stripTypes = code => ts.transpileModule(code,{ compilerOptions:{
  target:ts.ScriptTarget.ES2024, module:ts.ModuleKind.ESNext, verbatimModuleSyntax:true } }).outputText

export function declarations(root,sources) {
  mkdirSync(join(root,"dist"),{ recursive:true })
  const dir = mkdtempSync(join(root,"dist","declarations-"))
  const up = relative(dir,root).split(sep).join("/")
  try {
    writeFileSync(join(dir,"tsconfig.json"),JSON.stringify({ extends:up + "/tsconfig.json",
      compilerOptions:{ noEmit:false, declaration:true, emitDeclarationOnly:true, outDir:"out", rootDir:up },
      include:sources.map(source => up + "/" + source) }))
    const [command,args] = compilerCommand(findCompiler(root),["-p",join(dir,"tsconfig.json")])
    try {
      execFileSync(command,args,{ cwd:root, encoding:"utf8", stdio:["ignore","pipe","pipe"] })
    } catch (error) {
      throw new Error("Declarations failed\n" + error.stdout + error.stderr,{ cause:error })
    }
    return new Map(sources.map(source => [source,readFileSync(join(dir,"out",source.replace(/\.(?:vibe|ts)$/,".d.ts")),"utf8")]))
  } finally { rmSync(dir,{ recursive:true, force:true }) }
}

const declared = path => /^(.+\.vibe)\.[^./]+\.js$/.exec(path)?.[1]

export function closure(root,paths) {
  const seen = new Set(), queue = [...paths]
  while (queue.length) {
    const path = queue.pop()
    if (seen.has(path)) continue
    seen.add(path)
    if (!/\.(?:vibe|ts|mjs)$/.test(path)) continue
    for (const { fileName } of ts.preProcessFile(readFileSync(join(root,path),"utf8"),true,true).importedFiles) {
      if (!fileName.startsWith(".")) continue
      const target = relative(root,join(dirname(join(root,path)),fileName)).split(sep).join("/")
      if (!target.startsWith("gen/")) queue.push(target)
    }
  }
  return [...new Set([...paths,...[...seen].sort()])]
}
export function resolveImport(root,from,specifier) {
  const file = posix.join(posix.dirname(from),specifier)
  const base = file.replace(/\.js$/,"")
  if (file.endsWith(".js") && existsSync(join(root,base + ".vibe"))) return base + ".vibe"
  if (declared(file) && existsSync(join(root,declared(file)))) return file
  if (file.endsWith(".js") && !existsSync(join(root,file)) && existsSync(join(root,base + ".ts"))) return base + ".ts"
  assert.ok(existsSync(join(root,file)),"Unresolved import " + specifier + " in " + from)
  return file
}

export function compileVibe(root,sources) {
  const outputs = new Map()
  const queue = [...sources]
  while (queue.length) {
    const source = queue.pop()
    if (outputs.has(source)) continue
    const { code } = emitModule(join(root,source))
    const imports = []
    outputs.set(source,{ code, imports })
    rewrite(code,specifier => {
      if (specifier.startsWith(".")) {
        const target = resolveImport(root,source,specifier)
        imports.push([specifier,target])
        if (target.endsWith(".vibe") || declared(target)) queue.push(target)
      }
      return specifier
    })
  }
  return outputs
}

export const vendorFile = id => id.replace(/^@([^/]+)\//,"$1-")
export async function vendor(specifiers,dir,{ external = [] } = {}) {
  const { rolldown } = await import("rolldown")
  const input = Object.fromEntries(specifiers.map(specifier => [vendorFile(specifier),specifier]))
  const outside = id => isBuiltin(id) || external.some(name => id === name || id.startsWith(name + "/"))
  const bundle = await rolldown({ input, platform:"node", external:outside,
    resolve:{ conditionNames:["import","default"] }, onwarn(warning){ throw new Error(warning.message) } })
  try {
    await bundle.write({ dir, format:"esm", minify:true, entryFileNames:"[name].mjs", chunkFileNames:"chunks/[name]-[hash].mjs" })
  } finally { await bundle.close() }
  const licenses = [
    ["vibelang-runtime","../LICENSE","LICENSE.vibelang-runtime"],
    ["rolldown/package.json","LICENSE","LICENSE.rolldown"],["rolldown/package.json","THIRD-PARTY-LICENSE","NOTICE.rolldown"],
    ...external.includes("effect") ? [] : [["effect/package.json","LICENSE","LICENSE"],["effect/package.json","THIRD_PARTY_NOTICES.md","NOTICE"]],
    ...specifiers.includes("@effect/vitest") ? [["@effect/vitest/package.json","LICENSE","LICENSE.effect-vitest"]] : []
  ]
  for (const [entry,source,dest] of licenses) cpSync(new URL(source,import.meta.resolve(entry)),join(dir,dest))
  return readdirSync(dir,{ recursive:true,withFileTypes:true }).filter(entry => entry.isFile())
    .map(entry => relative(dir,join(entry.parentPath,entry.name)).split(sep).join("/")).sort()
}
