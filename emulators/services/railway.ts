// spec/index.md, "Story: Enter a simulation"
import { asRecord, sendJson, type EmulatorOptions } from "vibestack/emulate"
import { createLocalFixtureServer } from "../data/fixture-server.ts"
import { isMarker } from "../data/markers.ts"
import { execute, fields, GraphError, type Input, type Schema } from "./railway-graphql.ts"

type Row = { id:string, createdAt:string, updatedAt:string }
type Project = Row & { name:string, description:string | null, workspaceId:string | null, isPublic:boolean, prDeploys:boolean }
type Environment = Row & { projectId:string, name:string, isEphemeral:boolean }
type Service = Row & { projectId:string, name:string, icon:string | null }
type Source = { repo:string | null, image:string | null }
type Instance = Row & {
  serviceId:string, environmentId:string, source:Source | null, startCommand:string | null, buildCommand:string | null,
  rootDirectory:string | null, healthcheckPath:string | null, region:string, numReplicas:number, sleepApplication:boolean,
  restartPolicyType:string, restartPolicyMaxRetries:number,
}
type Deployment = Row & { projectId:string, serviceId:string, environmentId:string, status:string, url:null, staticUrl:null }
type State = {
  sequence:number, projects:Project[], environments:Environment[], services:Service[], instances:Instance[], deployments:Deployment[]
}

function input(raw:unknown, names:string):Input {
  const data = asRecord(raw)
  if (!data || Object.keys(data).some(key => !names.split(" ").includes(key))) throw new GraphError("Invalid or unsupported input field")
  return data
}

function required(value: unknown) {
  if (typeof value !== "string" || !value.trim() || value.length > 512) throw new GraphError("Expected a non-empty string of at most 512 characters")
  return value.trim()
}

function flag(value:unknown) {
  if (typeof value !== "boolean") throw new GraphError("Expected a boolean")
  return value
}

function integer(value:unknown, min:number, max:number) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) throw new GraphError("Integer outside allowed range")
  return value
}

function row<T extends Row>(rows:T[], id:unknown):T {
  const found = rows.find(item => item.id === id)
  if (!found) throw new GraphError("Resource not found")
  return found
}

type Page = ReturnType<typeof page>
function page(rows:Row[], args:Input) {
  const first = integer(args.first ?? 100,0,100)
  const cursor = (item:Row) => Buffer.from(item.id).toString("base64")
  const start = args.after == null ? 0 : rows.findIndex(item => cursor(item) === args.after) + 1
  if (args.after != null && !start) throw new GraphError("Invalid cursor")
  const edges = rows.slice(start,start+first).map(node => ({node,cursor:cursor(node)}))
  return {
    edges, totalCount:rows.length,
    pageInfo:{ startCursor:edges.at(0)?.cursor, endCursor:edges.at(-1)?.cursor, hasPreviousPage:start > 0, hasNextPage:start+first < rows.length },
  }
}

function schema(state:State):Schema {
  const fresh = ():Row => {
    const index = ++state.sequence
    const createdAt = new Date(Date.UTC(2026,0,1,0,0,index)).toISOString()
    return { id:"00000000-0000-4000-8000-"+String(index).padStart(12,"0"), createdAt, updatedAt:createdAt }
  }
  const changed = (item:Row) => { item.updatedAt = fresh().updatedAt }
  const instance = (args:Input) => {
    const found = state.instances.find(item => item.serviceId === args.serviceId && item.environmentId === args.environmentId)
    if (!found) throw new GraphError("Service instance not found in this environment")
    return found
  }
  const provision = (serviceId:string,environmentId:string,source:Source | null) => {
    state.instances.push({ ...fresh(), serviceId, environmentId, source, startCommand:null, buildCommand:null, rootDirectory:null,
      healthcheckPath:null, region:"us-west1", numReplicas:1, sleepApplication:false, restartPolicyType:"ON_FAILURE", restartPolicyMaxRetries:10 })
  }
  const environment = (projectId:string,name:string) => {
    if (state.environments.some(item => item.projectId === projectId && item.name === name)) throw new GraphError("Environment name is in use")
    const item = {...fresh(),projectId,name,isEphemeral:false}
    state.environments.push(item)
    for (const service of state.services.filter(s => s.projectId === projectId)) provision(service.id,item.id,null)
    return item
  }
  const projectSettings = (project:Project, data:Input) => {
    if ("name" in data) project.name = required(data.name)
    if ("description" in data) project.description = data.description == null ? null : required(data.description)
    if ("isPublic" in data) project.isPublic = flag(data.isPublic)
    if ("prDeploys" in data) project.prDeploys = flag(data.prDeploys)
    return project
  }
  const remove = (id:unknown,kind:"projects"|"services"|"environments") => {
    row<Row>(state[kind],id)
    const removedServices = new Set(state.services.filter(item => item.projectId === id || item.id === id).map(item => item.id))
    state.projects = state.projects.filter(item => item.id !== id)
    state.services = state.services.filter(item => !removedServices.has(item.id))
    state.environments = state.environments.filter(env => env.projectId !== id && env.id !== id)
    state.instances = state.instances.filter(item => item.environmentId !== id && !removedServices.has(item.serviceId))
    state.deployments = state.deployments.filter(item => item.environmentId !== id && !removedServices.has(item.serviceId))
    return true
  }
  const schema:Schema = {
    Query:fields<null>([],{
      me:["User","",() => ({id:"00000000-0000-4000-8000-000000000000",name:"Local Operator",email:"operator@example.test"})],
      projects:["ProjectConnection","workspaceId first after",(_,args) =>
        page(state.projects.filter(item => args.workspaceId == null || item.workspaceId === args.workspaceId),args)],
      project:["Project","id",(_,args) => row(state.projects,args.id)],
      environments:["EnvironmentConnection","projectId isEphemeral first after",(_,args) => {
        const {id} = row(state.projects,args.projectId)
        return page(state.environments.filter(e => e.projectId === id && (args.isEphemeral == null || e.isEphemeral === flag(args.isEphemeral))),args)
      }],
      environment:["Environment","id",(_,args) => row(state.environments,args.id)],
      service:["Service","id",(_,args) => row(state.services,args.id)],
      serviceInstance:["ServiceInstance","serviceId environmentId",(_,args) => instance(args)],
      deployments:["DeploymentConnection","input first after",(_,args) => {
        const data = input(args.input,"projectId environmentId serviceId")
        return page(state.deployments.filter(item => (data.projectId == null || item.projectId === data.projectId) &&
          (data.serviceId == null || item.serviceId === data.serviceId) && (data.environmentId == null || item.environmentId === data.environmentId)),args)
      }],
      deployment:["Deployment","id",(_,args) => row(state.deployments,args.id)],
    }),
    User:fields<{id:string,name:string,email:string}>(["id","name","email"]),
    Project:fields<Project>(["id","name","description","createdAt","updatedAt","workspaceId","isPublic","prDeploys"],{
      environments:["EnvironmentConnection","first after",(project,args) => page(state.environments.filter(item => item.projectId === project.id),args)],
      services:["ServiceConnection","first after",(project,args) => page(state.services.filter(item => item.projectId === project.id),args)],
    }),
    Environment:fields<Environment>(["id","name","projectId","createdAt","updatedAt","isEphemeral"],{
      serviceInstances:["ServiceInstanceConnection","first after",(env,args) => page(state.instances.filter(item => item.environmentId === env.id),args)],
    }),
    Service:fields<Service>(["id","name","projectId","createdAt","updatedAt","icon"]),
    ServiceInstance:fields<Instance>(["id","serviceId","environmentId","startCommand","buildCommand","rootDirectory","healthcheckPath","region",
      "numReplicas","sleepApplication","restartPolicyType","restartPolicyMaxRetries"],{
      serviceName:["","",item => row(state.services,item.serviceId).name],
      source:["ServiceSource","",item => item.source],
      latestDeployment:["Deployment","",item => state.deployments.find(d => d.serviceId === item.serviceId && d.environmentId === item.environmentId)],
    }),
    ServiceSource:fields<Source>(["repo","image"]),
    Deployment:fields<Deployment>(["id","projectId","environmentId","serviceId","status","createdAt","updatedAt","url","staticUrl"]),
    PageInfo:fields<Page["pageInfo"]>(["startCursor","endCursor","hasPreviousPage","hasNextPage"]),
    Mutation:fields<null>([],{
      projectCreate:["Project","input",(_,args) => {
        const data = input(args.input,"name description workspaceId isPublic prDeploys defaultEnvironmentName")
        const workspaceId = data.workspaceId == null ? null : required(data.workspaceId)
        const project = projectSettings({...fresh(),name:required(data.name),workspaceId,description:null,isPublic:false,prDeploys:false},data)
        state.projects.push(project)
        environment(project.id,required(data.defaultEnvironmentName ?? "production"))
        return project
      }],
      projectUpdate:["Project","id input",(_,args) => {
        const project = row(state.projects,args.id)
        changed(project)
        return projectSettings(project,input(args.input,"name description isPublic prDeploys"))
      }],
      projectDelete:["","id",(_,args) => remove(args.id,"projects")],
      environmentCreate:["Environment","input",(_,args) => {
        const data = input(args.input,"name projectId")
        return environment(row(state.projects,data.projectId).id,required(data.name))
      }],
      environmentRename:["","id input",(_,args) => {
        const env = row(state.environments,args.id)
        const name = required(input(args.input,"name").name)
        if (state.environments.some(e => e.projectId === env.projectId && e.name === name && e !== env)) throw new GraphError("Environment name is in use")
        env.name = name
        changed(env)
        return true
      }],
      environmentDelete:["","id",(_,args) => remove(args.id,"environments")],
      serviceCreate:["Service","input",(_,args) => {
        const data = input(args.input,"name projectId environmentId source icon")
        const project = row(state.projects,data.projectId)
        const environments = state.environments.filter(env => env.projectId === project.id)
        if (data.environmentId != null) row(environments,data.environmentId)
        const service = { ...fresh(), projectId:project.id, name:required(data.name), icon:data.icon == null ? null : required(data.icon) }
        let source:Source | null = null
        if (data.source != null) {
          const {repo,image} = input(data.source,"repo image")
          if ((repo == null) === (image == null)) throw new GraphError("Choose one source")
          source = { repo:repo == null ? null : required(repo), image:image == null ? null : required(image) }
        }
        state.services.push(service)
        for (const env of environments) provision(service.id,env.id,data.environmentId == null || env.id === data.environmentId ? source : null)
        return service
      }],
      serviceUpdate:["Service","id input",(_,args) => {
        const service = row(state.services,args.id)
        const data = input(args.input,"name icon")
        if ("name" in data) service.name = required(data.name)
        if ("icon" in data) service.icon = data.icon == null ? null : required(data.icon)
        changed(service)
        return service
      }],
      serviceDelete:["","id",(_,args) => remove(args.id,"services")],
      serviceInstanceUpdate:["","serviceId environmentId input",(_,args) => {
        const target = instance(args)
        const data = input(args.input,"sleepApplication startCommand buildCommand rootDirectory healthcheckPath region numReplicas restartPolicyType restartPolicyMaxRetries")
        for (const key of ["startCommand","buildCommand","rootDirectory","healthcheckPath"] as const) {
          if (key in data) target[key] = data[key] == null ? null : required(data[key])
        }
        if ("sleepApplication" in data) target.sleepApplication = flag(data.sleepApplication)
        if ("region" in data) target.region = required(data.region)
        if ("numReplicas" in data) target.numReplicas = integer(data.numReplicas,1,100)
        if ("restartPolicyMaxRetries" in data) target.restartPolicyMaxRetries = integer(data.restartPolicyMaxRetries,0,100)
        if ("restartPolicyType" in data) {
          target.restartPolicyType = required(data.restartPolicyType)
          if (!["ALWAYS","NEVER","ON_FAILURE"].includes(target.restartPolicyType)) throw new GraphError("Invalid restart policy")
        }
        changed(target)
        return true
      }],
      serviceInstanceDeployV2:["","serviceId environmentId",(_,args) => {
        const {serviceId,environmentId} = instance(args)
        const {projectId} = row(state.services,serviceId)
        const item = {...fresh(),projectId,serviceId,environmentId,status:"SUCCESS",url:null,staticUrl:null}
        state.deployments.unshift(item)
        return item.id
      }],
      deploymentRemove:["","id",(_,args) => {
        const item = row(state.deployments,args.id)
        item.status = "REMOVED"
        changed(item)
        return true
      }],
    }),
  }
  for (const type of ["Project","Environment","Service","ServiceInstance","Deployment"]) {
    schema[type+"Connection"] = fields<Page>(["totalCount"],{
      edges:[type+"Edge","",result => result.edges], pageInfo:["PageInfo","",result => result.pageInfo],
    })
    schema[type+"Edge"] = fields<Page["edges"][number]>(["cursor"],{node:[type,"",edge => edge.node]})
  }
  return schema
}

export async function createRailwayEmulator(options:EmulatorOptions = {}) {
  return createLocalFixtureServer<State>({
    options,
    createInitial:() => ({sequence:0,projects:[],environments:[],services:[],instances:[],deployments:[]}),
    onRequest:(req,res,ctx) => {
      const error = (status:number,message:string) => sendJson(res,status,{errors:[{message}]})
      if (req.pathname !== "/graphql/v2") return error(404,"Not found")
      if (req.method !== "POST") return error(405,"Expected POST")
      if (!isMarker("railway",req.method,req.pathname,"authorization",req.headers.authorization)) return error(401,"Not authorized")
      const body = asRecord(req.body)
      if (!body) return error(400,"Expected a JSON object")
      const pending = structuredClone(ctx.getState())
      try {
        const {mutation,data} = execute(schema(pending),body)
        if (mutation) ctx.setState(pending)
        return sendJson(res,200,{data})
      } catch (cause) {
        return error(200,cause instanceof GraphError ? cause.message : "Invalid GraphQL document")
      }
    },
  })
}
