// spec/index.md, "Story: Enter a simulation"
import { asRecord } from "vibestack/emulate"
import { evaluateValue, parseDocument, type Selection, type Value } from "../platform/graphql-language.ts"

export type Input = Record<string, unknown>
type Resolver<T> = (value:T, args:Input) => unknown
type Fields = Record<string, readonly [target:string, args:string, read:Resolver<unknown>]>
export type Schema = Record<string, Fields>
export class GraphError extends Error {}

export function fields<T>(columns: (keyof T & string)[], computed: Record<string, readonly [target:string, args:string, read:Resolver<T>]> = {}): Fields {
  const result:Fields = Object.create(null)
  for (const name of columns) result[name] = ["","",item => (item as T)[name]]
  for (const [name,[target,args,read]] of Object.entries(computed)) result[name] = [target,args,(item,params) => read(item as T,params)]
  return result
}

type Project = (value:unknown) => unknown

export function execute(schema:Schema, request:Input) {
  const {query,operationName,variables} = request
  if (typeof query !== "string" || query.length > 16_384) throw new GraphError("Expected a GraphQL document of at most 16384 characters")
  const document = parseDocument(query)
  const candidates = document.operations.filter(op => operationName == null || op.name === operationName)
  if (candidates.length !== 1) throw new GraphError("Select one operation by name")
  const [operation] = candidates
  const mutation = operation.type === "mutation"
  if (!mutation && operation.type !== "query") throw new GraphError("Expected query or mutation")
  const given = asRecord(variables ?? {})
  if (!given) throw new GraphError("Expected a variables object")
  const values:Input = Object.create(null)
  for (const {name,fallback} of operation.variables) {
    if (Object.hasOwn(values,name)) throw new GraphError("Duplicate variable")
    values[name] = Object.hasOwn(given,name) ? given[name] : fallback ? evaluateValue(fallback,{}) : null
  }
  const params = (entries: readonly (readonly [string,Value])[], allowed:string): Input => {
    const args:Input = Object.create(null)
    for (const [name,value] of entries) {
      if (!allowed.split(" ").includes(name) || Object.hasOwn(args,name)) throw new GraphError("Invalid argument " + name)
      if (value.kind === "variable" && !Object.hasOwn(values,value.name)) throw new GraphError("Undeclared variable")
      args[name] = evaluateValue(value,values)
    }
    return args
  }
  let remaining = 512
  let budget = 25_000
  function compile(type:string, selections:readonly Selection[], depth = 0):Project {
    const plan = new Map<string,Project>()
    function collect(items:readonly Selection[], level:number) {
      if (!items.length || level > 18) throw new GraphError("Empty or excessively nested selection")
      for (const item of items) {
        if (--remaining < 0) throw new GraphError("Query too complex")
        const included = item.directives.every(directive => {
          const condition = params(directive.args,"if").if
          if (typeof condition !== "boolean" || !["include","skip"].includes(directive.name)) throw new GraphError("Unsupported directive")
          return directive.name === "include" ? condition : !condition
        })
        if (!included) continue
        if (item.kind !== "field") {
          const fragment = item.kind === "spread" ? document.fragments.get(item.name) : item
          if (!fragment || (fragment.on && fragment.on !== type)) throw new GraphError("Invalid fragment for " + type)
          collect(fragment.selections,level+1)
          continue
        }
        const key = item.alias ?? item.name
        if (plan.has(key)) throw new GraphError("Duplicate response key " + key)
        const field = item.name === "__typename" ? ["","",() => type] as const : schema[type][item.name]
        if (!field) throw new GraphError("Unknown " + type + " field " + item.name)
        const [target,allowed,read] = field
        const args = params(item.args,allowed)
        if (Boolean(target) !== Boolean(item.selections)) throw new GraphError("Invalid selection for " + item.name)
        const project = item.selections ? compile(target,item.selections,level+1) : undefined
        plan.set(key,source => {
          if (--budget < 0) throw new GraphError("Result too large")
          const result = read(source,args)
          return !project || result == null ? result ?? null : Array.isArray(result) ? result.map(project) : project(result)
        })
      }
    }
    collect(selections,depth)
    return source => Object.fromEntries(Array.from(plan,([key,resolve]) => [key,resolve(source)]))
  }
  const project = compile(mutation ? "Mutation" : "Query",operation.selections)
  return {mutation,data:project(null)}
}
