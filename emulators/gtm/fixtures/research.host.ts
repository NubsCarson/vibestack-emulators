import { EventEmitter } from "node:events";
import { Readable } from "node:stream";

export const buffer = (text: string, encoding?: BufferEncoding) => Buffer.from(text, encoding);
export const response = (chunks: readonly Buffer[], statusCode: number, headers: Record<string, string>) =>
  Object.assign(Readable.from(chunks), { statusCode, headers });
export const request = () => new EventEmitter();
