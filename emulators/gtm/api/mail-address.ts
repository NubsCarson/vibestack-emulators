import { Schema as S } from "effect";

const domain = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const local = /^[a-z0-9_+'%-]+(?:\.[a-z0-9_+'%-]+)*$/i;

export function mailbox(address: string) {
  if (typeof address !== "string" || address.length > 254) return false;
  const [name, host, extra] = address.split("@");
  return !!host && extra === undefined && name.length <= 64 && local.test(name) && domain.test(host);
}

export const messageId = S.String.check(S.isMaxLength(512), S.isPattern(/^<[a-zA-Z0-9!#$%&'*+/=?^_\x60{|}~-]+(?:\.[a-zA-Z0-9!#$%&'*+/=?^_\x60{|}~-]+)*@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*>$/));
