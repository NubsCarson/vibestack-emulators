// spec/index.md, "Story: Enter a simulation / Only this machine reaches a site, by a loopback name or a hostname the catalog lists"
import { execFileSync } from "node:child_process"
import { createHash, X509Certificate } from "node:crypto"
import { mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import "vibelang/register"

function issue(directory) {
  const openssl = (...args) => execFileSync("openssl",args,{cwd:directory,stdio:["ignore","pipe","pipe"]})
  const key = ["-newkey","ec","-pkeyopt","ec_paramgen_curve:P-256","-noenc"]
  openssl("req","-x509",...key,"-days","2","-sha256","-subj","/CN=Vibestack temporary device test CA",
    "-addext","basicConstraints=critical,CA:TRUE,pathlen:0","-addext","keyUsage=critical,keyCertSign",
    "-addext","nameConstraints=critical,permitted;DNS:localhost,permitted;IP:127.0.0.1/255.255.255.255",
    "-keyout","issuer.key","-out","ca.pem")
  openssl("req","-new",...key,"-subj","/CN=localhost","-keyout","server.key","-out","server.csr")
  writeFileSync(join(directory,"server.ext"),[
    "basicConstraints=critical,CA:FALSE","keyUsage=critical,digitalSignature","extendedKeyUsage=serverAuth",
    "subjectAltName=DNS:localhost,IP:127.0.0.1","subjectKeyIdentifier=hash","authorityKeyIdentifier=keyid,issuer"
  ].join("\n"))
  const cert = openssl("x509","-req","-in","server.csr","-CA","ca.pem","-CAkey","issuer.key",
    "-set_serial","2","-days","1","-sha256","-extfile","server.ext")
  const privateKey = readFileSync(join(directory,"server.key"))
  for (const name of ["issuer.key","server.key","server.csr","server.ext"]) unlinkSync(join(directory,name))
  return {cert,key:privateKey}
}

export async function startDeviceTwins(port = 4479) {
  const { startTwins } = await import("../src/server.vibe")
  if (!Number.isInteger(port) || port < 0 || port > 65535 || port === 443)
    throw new Error("Choose a local HTTPS port other than 443, or use 0 to select one.")
  const directory = mkdtempSync(join(tmpdir(),"vibestack-device-"))
  const remove = () => rmSync(directory,{recursive:true,force:true})
  process.once("exit",remove)
  try {
    const tls = issue(directory)
    const caFile = join(directory,"ca.pem")
    const pem = readFileSync(caFile)
    const ca = new X509Certificate(pem)
    const server = await startTwins({ port, tls }).finally(() => tls.key.fill(0))
    const name = "Vibestack device simulation"
    return {
      name, origin:server.origin, caFile, caFileSha256:createHash("sha256").update(pem).digest("hex"),
      caSha256:ca.fingerprint256.replaceAll(":","").toLowerCase(),
      async close() {
        try { await server.close() } finally { process.off("exit",remove); remove() }
      }
    }
  } catch (error) {
    process.off("exit",remove)
    remove()
    throw error
  }
}

if (import.meta.main) {
  const server = await startDeviceTwins(Number(process.env.PORT ?? 4479))
  process.stdout.write(JSON.stringify(server)+"\n")
  for (const signal of ["SIGTERM","SIGINT"]) process.once(signal,() => { void server.close() })
}
