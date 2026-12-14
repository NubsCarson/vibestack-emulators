import { Schema as S } from "effect";

export const copy = S.NonEmptyString.check(S.isTrimmed(), S.isMaxLength(1000));

export function validText(text: string) {
  const normalized = text.normalize("NFKC");
  const lines = normalized.split("\n").map(line => line.trim().toLowerCase()).filter(Boolean);
  return !(Array.from(text).length > 500 || /[@#\p{Cs}\p{Cc}\p{Cf}]/u.test(normalized.replaceAll("\n", "").replaceAll("\u200d", "")) ||
    !normalized.replaceAll("\u200d", "").trim() || new Set(lines).size !== lines.length ||
    (normalized.match(/(?:https?:\/\/(?:www\.)?|www\.)/gi)?.length ?? 0) > 1);
}
