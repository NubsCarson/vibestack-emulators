import { sign, type KeyObject } from "node:crypto"
import { b58, u64 } from "./w4-chain-and-misc-wave4.host.ts"

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
const unb58 = (text: string) => {
  let n = 0n
  for (const c of text) n = n * 58n + BigInt(ALPHABET.indexOf(c))
  return Buffer.from(n.toString(16).padStart(64, "0"), "hex")
}
const vec = (n: number) => Buffer.from([n])
type Ix = { program: number, accounts: number[], data: Buffer }
type Lookup = { table: string, writable: number[], readonly: number[] }

export function signedMessage(signers: KeyObject[], header: [number, number, number], keys: string[], blockhash: string, instructions: Ix[], lookups?: Lookup[]) {
  const body = Buffer.concat([Buffer.from(header), vec(keys.length), ...keys.map(unb58), unb58(blockhash), vec(instructions.length),
    ...instructions.map(ix => Buffer.concat([Buffer.from([ix.program]), vec(ix.accounts.length), Buffer.from(ix.accounts), vec(ix.data.length), ix.data]))])
  const message = lookups ? Buffer.concat([Buffer.from([0x80]), body, vec(lookups.length),
    ...lookups.map(lookup => Buffer.concat([unb58(lookup.table), vec(lookup.writable.length), Buffer.from(lookup.writable), vec(lookup.readonly.length), Buffer.from(lookup.readonly)]))]) : body
  const signatures = signers.map(key => sign(null, message, key))
  const wire = Buffer.concat([vec(signatures.length), ...signatures, message])
  return { wire: wire.toString("base64"), signature: b58(signatures[0] ?? Buffer.alloc(64)) }
}

/** @throws {never} */
const tag = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b }
/** @throws {never} */
export const createTable = (slot: number, bump: number) => Buffer.concat([tag(0), u64(BigInt(slot)), Buffer.from([bump])])
/** @throws {never} */
export const freezeTable = () => tag(1)
/** @throws {never} */
export const extendTable = (addresses: string[]) => Buffer.concat([tag(2), u64(BigInt(addresses.length)), ...addresses.map(unb58)])
/** @throws {never} */
export const deactivateTable = () => tag(3)
/** @throws {never} */
export const closeTable = () => tag(4)
/** @throws {never} */
export const seedsFor = (authority: string, slot: number, bump: number) => [unb58(authority), u64(BigInt(slot)), Buffer.from([bump])]
/** @throws {never} */
export const utf8 = (text: string) => Buffer.from(text)
