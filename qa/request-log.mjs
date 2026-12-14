import assert from "node:assert/strict"

export async function verifyRequestLog(origin) {
  const headers = {"content-type":"application/json","x-vibestack-namespace":"audit"}
  const call = async (path,expected,body,extra) => {
    const response = await fetch(origin+path,{
      method:body ? "POST" : "GET",headers:{...headers,...extra},
      body:body ? JSON.stringify(body) : undefined,redirect:"error"
    })
    assert.equal(response.status,expected,path)
    return response.json()
  }
  const path = "/fixture-log"
  await call("/__control/fault",200,{path,method:"POST",status:422})
  await call(path+"?label=test-query",422,{label:"test-body"},{
    "x-api-key":"test-header","x-goog-api-key":"test-marker","x-other":"test-other",
    authorization:"Bearer test-marker",cookie:"demo=test-cookie"
  })
  const { requests } = await call("/__control/requests",200)
  assert.equal(requests.length,1)
  const [event] = requests
  assert.equal(event.method,"POST")
  assert.equal(event.path,path)
  assert.equal(event.namespace,"audit")
  assert.deepEqual(event.headers,{})
  assert.deepEqual(event.query,{})
  assert.ok(!Object.hasOwn(event,"body"))
  assert.doesNotMatch(JSON.stringify(event),/test-(?:query|body|header|marker|other|cookie)/)
  await call("/__control/reset",200,{})
  assert.deepEqual((await call("/__control/requests",200)).requests,[])
}
