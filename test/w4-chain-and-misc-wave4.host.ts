import { createECDH, createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, type KeyObject } from "node:crypto"

type Json = ReturnType<typeof JSON.parse>

export async function post(url: string, body: unknown, headers: Record<string, string> = {}) {
  const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) })
  return { status: response.status, headers: response.headers, json: await response.json() as Json }
}
export const rpc = async (url: string, method: string, params: unknown[] = []) => (await post(url, { jsonrpc: "2.0", id: 1, method, params })).json

/** @throws {never} */
export const keccak = (data: Uint8Array) => createHash("keccak-256").update(data).digest()
/** @throws {never} */
export const filled = (size: number, fill = size) => Buffer.alloc(size, fill)
/** @throws {never} */
export const concat = (...parts: (number[] | Uint8Array)[]) => Buffer.concat(parts.map(part => Buffer.from(part)))
/** @throws {never} */
export const hex = (data: Uint8Array) => Buffer.from(data).toString("hex")

const P = 2n ** 256n - 2n ** 32n - 977n
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n
type Point = [bigint, bigint] | null
const G: Point = [0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n, 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n]
const md = (a: bigint, m = P) => ((a % m) + m) % m
const pow = (b: bigint, e: bigint, m: bigint) => { let r = 1n; for (b = md(b, m); e > 0n; e >>= 1n, b = (b * b) % m) if (e & 1n) r = (r * b) % m; return r }
const inv = (a: bigint, m = P) => pow(a, m - 2n, m)
const add = (a: Point, b: Point): Point => {
  if (!a) return b
  if (!b) return a
  if (a[0] === b[0] && md(a[1] + b[1]) === 0n) return null
  const l = a[0] === b[0] ? md(3n * a[0] * a[0] * inv(2n * a[1])) : md((b[1] - a[1]) * inv(b[0] - a[0]))
  const x = md(l * l - a[0] - b[0])
  return [x, md(l * (a[0] - x) - a[1])]
}
const mul = (k: bigint, p: Point) => { let r: Point = null; for (let q = p; k > 0n; k >>= 1n, q = add(q, q)) if (k & 1n) r = add(r, q); return r }
const be = (n: bigint) => n === 0n ? Buffer.alloc(0) : Buffer.from(n.toString(16).padStart(Math.ceil(n.toString(16).length / 2) * 2, "0"), "hex")
type R = Buffer | R[]
const rlp = (v: R): Buffer => {
  const head = (base: number, len: number) => len < 56 ? Buffer.from([base + len]) : Buffer.concat([Buffer.from([base + 55 + be(BigInt(len)).length]), be(BigInt(len))])
  if (Buffer.isBuffer(v)) return v.length === 1 && (v[0] ?? 0) < 0x80 ? v : Buffer.concat([head(0x80, v.length), v])
  const body = Buffer.concat(v.map(rlp))
  return Buffer.concat([head(0xc0, body.length), body])
}
export const addressOf = (key: string) => {
  const ecdh = createECDH("secp256k1")
  ecdh.setPrivateKey(Buffer.from(key.slice(2), "hex"))
  return "0x" + keccak(ecdh.getPublicKey().subarray(1)).subarray(12).toString("hex")
}
export function signedTx(key: string, tx: { chainId: bigint, nonce: bigint, tip?: bigint, maxFee?: bigint, gas: bigint, to: string, value?: bigint, data?: string }) {
  const fields: R[] = [be(tx.chainId), be(tx.nonce), be(tx.tip ?? 100_000_000n), be(tx.maxFee ?? 3_000_000_000n), be(tx.gas), Buffer.from(tx.to.slice(2), "hex"),
    be(tx.value ?? 0n), Buffer.from((tx.data ?? "0x").slice(2), "hex"), []]
  const hash = keccak(Buffer.concat([Buffer.from([2]), rlp(fields)]))
  const d = BigInt(key)
  const e = BigInt("0x" + hash.toString("hex"))
  const k = md(BigInt("0x" + createHash("sha256").update(key + hash.toString("hex")).digest("hex")), N) || 1n
  const point = mul(k, G) ?? [0n, 0n]
  const r = md(point[0], N)
  let s = md(inv(k, N) * (e + r * d), N)
  let parity = Number(point[1] & 1n)
  if (s > N / 2n) { s = N - s; parity ^= 1 }
  return "0x" + Buffer.concat([Buffer.from([2]), rlp([...fields, be(BigInt(parity)), be(r), be(s)])]).toString("hex")
}
export const rawHash = (raw: string) => "0x" + keccak(Buffer.from(raw.slice(2), "hex")).toString("hex")
export const DEV = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"
/** @throws {never} */
export const word = (n: bigint) => n.toString(16).padStart(64, "0")

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
/** @throws {never} */
export const b58 = (bytes: Uint8Array) => {
  let n = BigInt("0x" + (Buffer.from(bytes).toString("hex") || "0")), out = ""
  while (n > 0n) { out = ALPHABET[Number(n % 58n)] + out; n /= 58n }
  for (const byte of bytes) { if (byte) break; out = "1" + out }
  return out
}
const unb58 = (text: string) => {
  let n = 0n
  for (const c of text) n = n * 58n + BigInt(ALPHABET.indexOf(c))
  return Buffer.from(n.toString(16).padStart(64, "0"), "hex")
}
const wallet = (key: KeyObject) => ({ key, address: b58(Buffer.from(createPublicKey(key).export({ format: "jwk" }).x ?? "", "base64url")) })
export const devWallet = (index: number) => wallet(createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"),
  createHash("sha256").update("vibestack solana dev wallet " + String(index)).digest()]), format: "der", type: "pkcs8" }))
export const freshWallet = () => wallet(generateKeyPairSync("ed25519").privateKey)
/** @throws {never} */
export const u64 = (n: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(n); return b }
/** @throws {never} */
export const transferData = (lamports: bigint) => Buffer.concat([Buffer.from([2, 0, 0, 0]), u64(lamports)])
const shortVec = (n: number) => Buffer.from([n])
export function solanaTx(signers: KeyObject[], header: [number, number, number], keys: string[], blockhash: string, instructions: { program: number, accounts: number[], data: Buffer }[]) {
  const message = Buffer.concat([Buffer.from(header), shortVec(keys.length), ...keys.map(unb58), unb58(blockhash), shortVec(instructions.length),
    ...instructions.map(ix => Buffer.concat([Buffer.from([ix.program]), shortVec(ix.accounts.length), Buffer.from(ix.accounts), shortVec(ix.data.length), ix.data]))])
  const signatures = signers.map(key => sign(null, message, key))
  const wire = Buffer.concat([shortVec(signatures.length), ...signatures, message])
  return { wire: wire.toString("base64"), base58: b58(wire), message: message.toString("base64"), signature: b58(signatures[0] ?? Buffer.alloc(64)) }
}
/** @throws {never} */
export const forge = (wire: string, index: number) => {
  const forged = Buffer.from(wire, "base64")
  forged[index] = (forged[index] ?? 0) ^ 0xff
  return forged.toString("base64")
}

export async function rpcSocket(url: string) {
  const ws = new WebSocket(url)
  const inbox: Json[] = []
  const waiters: (() => void)[] = []
  ws.addEventListener("message", event => {
    inbox.push(JSON.parse(String(event.data)))
    waiters.splice(0).forEach(wake => wake())
  })
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve)
    ws.addEventListener("error", reject)
  })
  const next = async (match: (message: Json) => boolean): Promise<Json> => {
    const index = inbox.findIndex(match)
    if (index >= 0) return inbox.splice(index, 1)[0]
    await new Promise<void>(wake => waiters.push(wake))
    return next(match)
  }
  const call = async (id: number, method: string, params: unknown[] = []) => {
    ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }))
    return next(message => message.id === id)
  }
  /** @throws {never} */
  const close = () => ws.close()
  return { next, call, close, pending: () => inbox.length }
}
