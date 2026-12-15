// spec/index.md, "Story: Enter a simulation"
import { expect, test } from "vitest"
import { baseUrlPaths } from "../emulators/environment.ts"
import { startProvider } from "../emulators/providers.ts"

test("Railway project, environment, service and deployment lifecycles stay in the local namespace", async () => {
  const provider = await startProvider("railway")
  const path = baseUrlPaths.railway.RAILWAY_GRAPHQL_URL
  const send = async (data:object,ns = "studio",extra = {},status = 200,route = path) => {
    const response = await fetch(provider.origin+route,{
      method:"POST",redirect:"error",
      headers:{"content-type":"application/json",authorization:"Bearer sim-railway-api-token","x-vibestack-namespace":ns,...extra},
      body:JSON.stringify(data)
    })
    expect(response.status,route).toBe(status)
    return response.json()
  }
  const graph = async (query:string,variables = {},operationName?:string,ns = "studio") => {
    const reply = await send({query,variables,operationName},ns)
    expect(reply.errors,query).toBeUndefined()
    return reply.data
  }
  const refuses = async (query:string,variables = {},ns = "studio") => {
    const reply = await send({query,variables},ns)
    expect(reply.errors,query).toMatchObject([{message:expect.any(String)}])
    expect(reply).not.toHaveProperty("data")
  }
  try {
    expect(path).toBe("/graphql/v2")
    const list = "{projects{totalCount edges{node{name}}}}"
    const empty = {projects:{totalCount:0,edges:[]}}
    expect(await graph(list)).toEqual(empty)
    const create = "mutation Add($input:ProjectCreateInput!){ p:projectCreate(input:$input){ ...ProjectInfo } } fragment ProjectInfo on Project { id name workspaceId environments{edges{node{id name}}} }"
    const input = {name:"Workshop",workspaceId:"local"}
    await send({query:create,variables:{input}},"studio",{authorization:"Bearer invalid"},401)
    await send({query:create,variables:{input}},"studio",{origin:"https://outside.invalid"},403)
    await send({query:create,variables:{input}},"studio",{},404,"/graphql")
    expect(await graph(list)).toEqual(empty)
    await refuses(create,{input:{name:"Bad selection",variables:{password:"never-retained"}}})
    await refuses(create.replace("id name workspaceId","unsupported"),{input})
    await refuses("mutation { projectCreate(input:{name:\"Invalid\"}){id} serviceDelete(id:\"missing\") }")
    await refuses("query { me { ...Loop }} fragment Loop on User { ...Loop }")
    await refuses("mutation { projectCreate(input:{name:\"Invalid\"}){id} ")
    await refuses("query { projectCreate(input:{name:\"Invalid\"}) { id } }")
    await refuses("query One { me { id } } query Two { me { id } }")
    await refuses("{projects { edges { node { unsupported } } } }")
    expect(await graph(list)).toEqual(empty)
    const {p} = await graph(create,{input})
    const projectId = p.id
    const {id:environmentId,name} = p.environments.edges[0].node
    expect(name).toBe("production")
    expect(p.workspaceId).toBe("local")
    expect(await graph(list,{},undefined,"other")).toEqual(empty)
    await refuses("query Read($id:String!){project(id:$id){id}}",{id:projectId},"other")
    const {e} = await graph("mutation($input: EnvironmentCreateInput!) {e: environmentCreate(input:$input) {id name}}",{input:{projectId,name:"staging"}})
    const source = {image:"example.test/catalog:v1"}
    const {serviceCreate} = await graph("mutation($input:ServiceCreateInput!){serviceCreate(input:$input){id name projectId}}",{
      input:{projectId,environmentId,name:"Catalog",source}
    })
    const serviceId = serviceCreate.id
    expect(serviceCreate).toEqual({id:serviceId,name:"Catalog",projectId})
    const params = {serviceId,environmentId}
    const scope = "($serviceId:String!,$environmentId:String!)"
    const args = "serviceId:$serviceId,environmentId:$environmentId"
    const read = "query Info"+scope+"{ serviceInstance("+args+"){serviceName source{image} sleepApplication numReplicas latestDeployment{id status}}}"
    const before = {serviceName:"Catalog",source,sleepApplication:false,numReplicas:1,latestDeployment:null}
    expect((await graph(read,params)).serviceInstance).toEqual(before)
    const update = "mutation Configure($serviceId:String!,$environmentId:String!,$input:ServiceInstanceUpdateInput!){serviceInstanceUpdate("+args+",input:$input)}"
    await refuses(update,{...params,input:{sleepApplication:true,numReplicas:0}})
    await refuses(update,{...params,input:{sleepApplication:"false"}})
    expect((await graph(read,params)).serviceInstance).toEqual(before)
    expect(await graph(update,{...params,input:{sleepApplication:true,numReplicas:2}})).toEqual({serviceInstanceUpdate:true})
    expect((await graph(read,params)).serviceInstance).toEqual({...before,sleepApplication:true,numReplicas:2})
    expect((await graph(read,{serviceId,environmentId:e.id})).serviceInstance).toEqual({...before,source:null})
    const {deployment} = await graph("mutation Launch"+scope+"{deployment:serviceInstanceDeployV2("+args+")}",params)
    const expected = {id:deployment,status:"SUCCESS"}
    expect((await graph(read,params)).serviceInstance.latestDeployment).toEqual(expected)
    const history = "query List($input:DeploymentListInput!, $n:Int=1){deployments(input:$input,first:$n){edges{node{id status}}}}"
    expect(await graph(history,{input:params})).toEqual({deployments:{edges:[{node:expected}]}})
    await graph("mutation($id:String!){deploymentRemove(id:$id)}",{id:deployment})
    expect(await graph("query($id:String!){deployment(id:$id){status}}",{id:deployment})).toEqual({deployment:{status:"REMOVED"}})
    const select = "query Lookup($id:String!,$details:Boolean=true){project(id:$id){name services @include(if:$details){edges{node{name}}} environments(first:1){pageInfo{endCursor hasNextPage} edges{node{name}}}}} query Me {me{name}}"
    const {project} = await graph(select,{id:projectId},"Lookup")
    expect(project.services.edges).toEqual([{node:{name:"Catalog"}}])
    expect(project.environments.pageInfo.hasNextPage).toBe(true)
    const second = await graph("query More($id:String!,$after:String!){environments(projectId:$id,first:1,after:$after){edges{node{name}} pageInfo{hasNextPage}}}",{id:projectId,after:project.environments.pageInfo.endCursor})
    expect(second.environments).toEqual({edges:[{node:{name:"staging"}}],pageInfo:{hasNextPage:false}})
    expect((await graph(select,{id:projectId,details:false},"Lookup")).project).not.toHaveProperty("services")
    expect(await graph(select,{},"Me")).toEqual({me:{name:"Local Operator"}})
    await graph("mutation($id:String!){environmentDelete(id:$id)}",{id:e.id})
    await refuses(read,{serviceId,environmentId:e.id})
    await graph("mutation($id:String!){projectDelete(id:$id)}",{id:projectId})
    expect(await graph(list)).toEqual(empty)
    await refuses(read,params)
    await refuses("query($id:String!){deployment(id:$id){id}}",{id:deployment})
    await graph(create,{input})
    await graph(create,{input:{name:"Library"}},undefined,"other")
    const requests = await fetch(provider.origin+"/__control/requests",{redirect:"error",headers:{"x-vibestack-namespace":"studio"}})
    expect(await requests.text()).not.toMatch(/sim-railway-api-token|never-retained|Workshop/)
    await send({},"studio",{},200,"/__control/reset")
    expect(await graph(list)).toEqual(empty)
    expect(await graph(list,{},undefined,"other")).toEqual({projects:{totalCount:1,edges:[{node:{name:"Library"}}]}})
  } finally { await provider.stop() }
})
