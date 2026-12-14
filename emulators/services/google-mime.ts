import { escapeHtml } from "vibestack/emulate";

export interface GoogleMessageAttachment {
  readonly partId: string;
  readonly attachmentId: string;
  readonly filename: string;
  readonly mimeType: string;
  readonly size: number;
  readonly dataBase64Url: string;
}

export type GoogleMessageSuspicion = string;

export interface GoogleEmailMessage {
  readonly id: string;
  readonly threadId: string;
  readonly historyId: string;
  readonly internalDate: string;
  readonly from: string;
  readonly to: string;
  readonly cc?: string;
  readonly bcc?: string;
  readonly replyTo?: string;
  readonly subject: string;
  readonly dateHeader: string;
  readonly messageIdHeader: string;
  readonly inReplyTo?: string;
  readonly references?: string;
  readonly snippet: string;
  readonly body: string;
  readonly html?: string;
  readonly labelIds: readonly string[];
  readonly attachments: readonly GoogleMessageAttachment[];
  readonly rawMime?: string;
  readonly suspicion?: GoogleMessageSuspicion;
}

export interface ParsedRfc822Message {
  readonly from?: string;
  readonly to?: string;
  readonly cc?: string;
  readonly bcc?: string;
  readonly replyTo?: string;
  readonly subject?: string;
  readonly dateHeader?: string;
  readonly messageIdHeader?: string;
  readonly inReplyTo?: string;
  readonly references?: string;
  readonly body: string;
  readonly html?: string;
  readonly attachments: readonly {
    readonly filename: string;
    readonly mimeType: string;
    readonly dataBase64Url: string;
    readonly size: number;
  }[];
  readonly rawMime: string;
}

export function decodeBase64Flexible(input: string): Buffer {
  const cleaned = input.replace(/\s+/g, "");
  if (cleaned.includes("-") || cleaned.includes("_")) {
    return Buffer.from(cleaned, "base64url");
  }
  return Buffer.from(cleaned, "base64");
}

function decodeQuotedPrintable(input: string): string {
  const unwrapped = input.replace(/=\r?\n/g, "");
  const bytes: number[] = [];
  for (let i = 0; i < unwrapped.length; i += 1) {
    if (unwrapped[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(unwrapped.slice(i + 1, i + 3))) {
      bytes.push(Number.parseInt(unwrapped.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(unwrapped.charCodeAt(i) & 0xff);
    }
  }
  return Buffer.from(bytes).toString("utf8");
}

function decodeRfc2047(value: string): string {
  const joined = value.replace(/\?=\s+=\?/g, "?==?");
  return joined.replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g, (_full, _charset: string, enc: string, text: string) => {
    if (enc.toUpperCase() === "B") {
      return Buffer.from(text, "base64").toString("utf8");
    }
    return decodeQuotedPrintable(text.replaceAll("_", " "));
  });
}

function parseHeadersBlock(block: string): Map<string, string> {
  const unfolded = block.replace(/\r?\n[ \t]+/g, " ");
  const headers = new Map<string, string>();
  for (const line of unfolded.split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const name = line.slice(0, idx).trim().toLowerCase();
    const val = decodeRfc2047(line.slice(idx + 1).trim());
    headers.set(name, val);
  }
  return headers;
}

function decodePartBody(raw: string, encoding: string | undefined): Buffer {
  const enc = (encoding ?? "").trim().toLowerCase();
  if (enc === "base64") {
    return Buffer.from(raw.replace(/\s+/g, ""), "base64");
  }
  if (enc === "quoted-printable") {
    return Buffer.from(decodeQuotedPrintable(raw), "utf8");
  }
  return Buffer.from(raw, "utf8");
}

function extractFilename(headers: ReadonlyMap<string, string>): string | undefined {
  const disp = headers.get("content-disposition") ?? "";
  const ct = headers.get("content-type") ?? "";
  const rfc5987 = /filename\*\s*=\s*UTF-8''([^;\r\n]+)/i.exec(disp);
  if (rfc5987?.[1]) {
    try {
      return decodeURIComponent(rfc5987[1].trim());
    } catch {
      return rfc5987[1].trim();
    }
  }
  const quoted = /filename\s*=\s*"([^"]+)"/i.exec(disp) ?? /name\s*=\s*"([^"]+)"/i.exec(ct);
  if (quoted?.[1]) return quoted[1].trim();
  const bare = /filename\s*=\s*([^;\s]+)/i.exec(disp) ?? /name\s*=\s*([^;\s]+)/i.exec(ct);
  return bare?.[1]?.trim();
}

function parseMimeEntity(
  headers: ReadonlyMap<string, string>,
  bodyRaw: string,
  out: {
    plain?: string;
    html?: string;
    attachments: { filename: string; mimeType: string; dataBase64Url: string; size: number }[];
  },
): void {
  const contentType = headers.get("content-type") ?? "text/plain; charset=UTF-8";
  const mimeType = (contentType.split(";")[0] ?? "text/plain").trim().toLowerCase();
  const boundaryMatch = /boundary\s*=\s*(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  if (mimeType.startsWith("multipart/") && boundaryMatch) {
    const boundary = boundaryMatch[1] ?? boundaryMatch[2] ?? "";
    const parts = bodyRaw.split(`--${boundary}`);
    for (const part of parts.slice(1)) {
      const trimmed = part.replace(/^\r?\n/, "");
      if (trimmed.startsWith("--") || trimmed.trim() === "") continue;
      const splitIdx = trimmed.indexOf("\r\n\r\n");
      const lfIdx = trimmed.indexOf("\n\n");
      const sepIdx = splitIdx >= 0 ? splitIdx : lfIdx;
      const sepLen = splitIdx >= 0 ? 4 : 2;
      if (sepIdx < 0) continue;
      const partHeaders = parseHeadersBlock(trimmed.slice(0, sepIdx));
      const partBody = trimmed.slice(sepIdx + sepLen).replace(/\r?\n$/, "");
      parseMimeEntity(partHeaders, partBody, out);
    }
    return;
  }
  const bytes = decodePartBody(bodyRaw, headers.get("content-transfer-encoding"));
  const filename = extractFilename(headers);
  const disposition = (headers.get("content-disposition") ?? "").toLowerCase();
  if (filename || disposition.startsWith("attachment")) {
    out.attachments.push({
      filename: filename ?? "attachment.bin",
      mimeType,
      dataBase64Url: bytes.toString("base64url"),
      size: bytes.byteLength,
    });
    return;
  }
  if (mimeType === "text/html") {
    out.html = bytes.toString("utf8");
    return;
  }
  if (out.plain === undefined) {
    out.plain = bytes.toString("utf8");
  }
}

export function parseRawRfc822(rawInput: string): ParsedRfc822Message {
  const rawMime = decodeBase64Flexible(rawInput).toString("utf8");
  const crlfIdx = rawMime.indexOf("\r\n\r\n");
  const lfIdx = rawMime.indexOf("\n\n");
  const sepIdx = crlfIdx >= 0 ? crlfIdx : lfIdx;
  const sepLen = crlfIdx >= 0 ? 4 : 2;
  if (sepIdx < 0) {
    return { body: rawMime, attachments: [], rawMime };
  }
  const headers = parseHeadersBlock(rawMime.slice(0, sepIdx));
  const bodySection = rawMime.slice(sepIdx + sepLen);
  const parsed: {
    plain?: string;
    html?: string;
    attachments: { filename: string; mimeType: string; dataBase64Url: string; size: number }[];
  } = { attachments: [] };
  parseMimeEntity(headers, bodySection, parsed);
  return {
    from: headers.get("from"),
    to: headers.get("to"),
    cc: headers.get("cc"),
    bcc: headers.get("bcc"),
    replyTo: headers.get("reply-to"),
    subject: headers.get("subject"),
    dateHeader: headers.get("date"),
    messageIdHeader: headers.get("message-id"),
    inReplyTo: headers.get("in-reply-to"),
    references: headers.get("references"),
    body: parsed.plain ?? (parsed.html ? stripHtmlTags(parsed.html) : ""),
    html: parsed.html,
    attachments: parsed.attachments,
    rawMime,
  };
}

export function stripHtmlTags(html: string): string {
  return html
    .replace(/<(script|style|head)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^<>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function synthesizeRfc822(msg: GoogleEmailMessage): string {
  if (msg.rawMime) return msg.rawMime;
  const baseHeaders = [
    `From: ${msg.from}`,
    `To: ${msg.to}`,
    ...(msg.cc ? [`Cc: ${msg.cc}`] : []),
    ...(msg.bcc ? [`Bcc: ${msg.bcc}`] : []),
    ...(msg.replyTo ? [`Reply-To: ${msg.replyTo}`] : []),
    `Subject: ${msg.subject}`,
    `Date: ${msg.dateHeader}`,
    `Message-ID: ${msg.messageIdHeader}`,
    ...(msg.inReplyTo ? [`In-Reply-To: ${msg.inReplyTo}`] : []),
    ...(msg.references ? [`References: ${msg.references}`] : []),
    "MIME-Version: 1.0",
  ];
  if (msg.attachments.length === 0 && !msg.html) {
    return [...baseHeaders, "Content-Type: text/plain; charset=UTF-8", "", msg.body].join("\r\n");
  }
  const boundary = `emu-${msg.id}`;
  const lines = [...baseHeaders, `Content-Type: multipart/mixed; boundary="${boundary}"`, "", `--${boundary}`, "Content-Type: text/plain; charset=UTF-8", "", msg.body];
  if (msg.html) {
    lines.push(`--${boundary}`, "Content-Type: text/html; charset=UTF-8", "", msg.html);
  }
  for (const att of msg.attachments) {
    const stdB64 = Buffer.from(att.dataBase64Url, "base64url").toString("base64");
    lines.push(
      `--${boundary}`,
      `Content-Type: ${att.mimeType}; name="${att.filename}"`,
      `Content-Disposition: attachment; filename="${att.filename}"`,
      "Content-Transfer-Encoding: base64",
      "",
      stdB64,
    );
  }
  lines.push(`--${boundary}--`);
  return lines.join("\r\n");
}

function outerMimeType(msg: GoogleEmailMessage): string {
  if (msg.attachments.length > 0) return "multipart/mixed";
  if (msg.html) return "multipart/alternative";
  return "text/plain";
}

function buildMessageHeaders(msg: GoogleEmailMessage): { readonly name: string; readonly value: string }[] {
  const mime = outerMimeType(msg);
  const contentType = mime === "text/plain" ? "text/plain; charset=UTF-8" : `${mime}; boundary="emu-${msg.id}"`;
  return [
    { name: "From", value: msg.from },
    { name: "To", value: msg.to },
    ...(msg.cc ? [{ name: "Cc", value: msg.cc }] : []),
    ...(msg.bcc ? [{ name: "Bcc", value: msg.bcc }] : []),
    ...(msg.replyTo ? [{ name: "Reply-To", value: msg.replyTo }] : []),
    { name: "Subject", value: msg.subject },
    { name: "Date", value: msg.dateHeader },
    { name: "Message-ID", value: msg.messageIdHeader },
    ...(msg.inReplyTo ? [{ name: "In-Reply-To", value: msg.inReplyTo }] : []),
    ...(msg.references ? [{ name: "References", value: msg.references }] : []),
    { name: "Content-Type", value: contentType },
  ];
}

export function formatGmailMessage(
  msg: GoogleEmailMessage,
  format: "full" | "metadata" | "minimal" | "raw" = "full",
  metadataHeaders: readonly string[] = [],
): Record<string, unknown> {
  const rawMime = synthesizeRfc822(msg);
  const sizeEstimate = Buffer.byteLength(rawMime, "utf8");
  const base = {
    id: msg.id,
    threadId: msg.threadId,
    labelIds: [...msg.labelIds],
    snippet: msg.snippet,
    historyId: msg.historyId,
    internalDate: msg.internalDate,
    sizeEstimate,
    ...(msg.suspicion ? { suspicion: msg.suspicion } : {}),
  };
  if (format === "minimal") return base;
  if (format === "raw") {
    return { ...base, raw: Buffer.from(rawMime, "utf8").toString("base64url") };
  }
  const allHeaders = buildMessageHeaders(msg);
  const mime = outerMimeType(msg);
  if (format === "metadata") {
    const allowed = new Set(metadataHeaders.map((h) => h.toLowerCase()));
    const headers = allowed.size > 0 ? allHeaders.filter((h) => allowed.has(h.name.toLowerCase())) : allHeaders;
    return {
      ...base,
      payload: {
        partId: "",
        mimeType: mime,
        filename: "",
        headers,
        body: { size: 0 },
      },
    };
  }
  const bodyBuf = Buffer.from(msg.body, "utf8");
  const plainPart = {
    partId: msg.attachments.length > 0 && msg.html ? "0.0" : "0",
    mimeType: "text/plain",
    filename: "",
    headers: [{ name: "Content-Type", value: "text/plain; charset=UTF-8" }],
    body: { size: bodyBuf.byteLength, data: bodyBuf.toString("base64url") },
  };
  if (msg.attachments.length === 0 && !msg.html) {
    return {
      ...base,
      payload: {
        partId: "",
        mimeType: "text/plain",
        filename: "",
        headers: allHeaders,
        body: { size: bodyBuf.byteLength, data: bodyBuf.toString("base64url") },
      },
    };
  }
  const htmlBuf = msg.html ? Buffer.from(msg.html, "utf8") : undefined;
  const htmlPart = htmlBuf
    ? {
        partId: msg.attachments.length > 0 ? "0.1" : "1",
        mimeType: "text/html",
        filename: "",
        headers: [{ name: "Content-Type", value: "text/html; charset=UTF-8" }],
        body: { size: htmlBuf.byteLength, data: htmlBuf.toString("base64url") },
      }
    : undefined;
  if (msg.attachments.length === 0 && htmlPart) {
    return {
      ...base,
      payload: {
        partId: "",
        mimeType: "multipart/alternative",
        filename: "",
        headers: allHeaders,
        body: { size: 0 },
        parts: [plainPart, htmlPart],
      },
    };
  }
  const bodyContainer = htmlPart
    ? {
        partId: "0",
        mimeType: "multipart/alternative",
        filename: "",
        headers: [{ name: "Content-Type", value: `multipart/alternative; boundary="alt-${msg.id}"` }],
        body: { size: 0 },
        parts: [plainPart, htmlPart],
      }
    : plainPart;
  const attachmentParts = msg.attachments.map((att) => ({
    partId: att.partId,
    mimeType: att.mimeType,
    filename: att.filename,
    headers: [
      { name: "Content-Type", value: `${att.mimeType}; name="${att.filename}"` },
      { name: "Content-Disposition", value: `attachment; filename="${att.filename}"` },
    ],
    body: { attachmentId: att.attachmentId, size: att.size },
  }));
  return {
    ...base,
    payload: {
      partId: "",
      mimeType: "multipart/mixed",
      filename: "",
      headers: allHeaders,
      body: { size: 0 },
      parts: [bodyContainer, ...attachmentParts],
    },
  };
}

function tokenizeGmailQuery(q: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < q.length; i += 1) {
    const ch = q[i] ?? "";
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (!inQuotes && /\s/.test(ch)) {
      if (current !== "") {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (current !== "") tokens.push(current);
  return tokens;
}

const FOLDER_LABEL_MAP: Readonly<Record<string, string>> = {
  inbox: "INBOX",
  sent: "SENT",
  draft: "DRAFT",
  drafts: "DRAFT",
  trash: "TRASH",
  spam: "SPAM",
  starred: "STARRED",
  important: "IMPORTANT",
};

function matchesSingleToken(msg: GoogleEmailMessage, token: string): boolean {
  const negated = token.startsWith("-") && token.length > 1;
  const raw = negated ? token.slice(1) : token;
  const lower = raw.toLowerCase();
  const labels = new Set(msg.labelIds.map((l) => l.toUpperCase()));
  let matched: boolean;
  if (lower.startsWith("in:")) {
    const target = lower.slice(3);
    if (target === "anywhere") {
      matched = true;
    } else {
      const mapped = FOLDER_LABEL_MAP[target] ?? target.toUpperCase();
      matched = labels.has(mapped);
    }
  } else if (lower.startsWith("label:")) {
    matched = labels.has(lower.slice(6).toUpperCase());
  } else if (lower === "is:unread") {
    matched = labels.has("UNREAD");
  } else if (lower === "is:read") {
    matched = !labels.has("UNREAD");
  } else if (lower === "is:starred") {
    matched = labels.has("STARRED");
  } else if (lower === "has:attachment") {
    matched = msg.attachments.length > 0;
  } else if (lower.startsWith("from:")) {
    matched = msg.from.toLowerCase().includes(lower.slice(5));
  } else if (lower.startsWith("to:")) {
    matched = `${msg.to} ${msg.cc ?? ""}`.toLowerCase().includes(lower.slice(3));
  } else if (lower.startsWith("subject:")) {
    matched = msg.subject.toLowerCase().includes(lower.slice(8));
  } else if (lower.startsWith("rfc822msgid:")) {
    const wanted = lower.slice(12).replace(/^<|>$/g, "");
    matched = msg.messageIdHeader.toLowerCase().replace(/^<|>$/g, "") === wanted;
  } else {
    const haystack = [
      msg.subject,
      msg.from,
      msg.to,
      msg.cc ?? "",
      msg.snippet,
      msg.body,
      ...msg.attachments.map((a) => a.filename),
    ]
      .join(" ")
      .toLowerCase();
    matched = haystack.includes(lower);
  }
  return negated ? !matched : matched;
}

export function matchesGmailQuery(
  msg: GoogleEmailMessage,
  q: string,
  labelFilter: readonly string[],
  includeSpamTrash: boolean,
): boolean {
  const msgLabels = new Set(msg.labelIds.map((l) => l.toUpperCase()));
  for (const required of labelFilter) {
    if (!msgLabels.has(required.toUpperCase())) return false;
  }
  const tokens = tokenizeGmailQuery(q);
  const queryRequestsSpamTrash = tokens.some((tok) => {
    const l = tok.toLowerCase();
    return l === "in:trash" || l === "in:spam" || l === "in:anywhere" || l === "label:trash" || l === "label:spam";
  });
  const filterRequestsSpamTrash = labelFilter.some((l) => {
    const up = l.toUpperCase();
    return up === "TRASH" || up === "SPAM";
  });
  if (!includeSpamTrash && !queryRequestsSpamTrash && !filterRequestsSpamTrash) {
    if (msgLabels.has("TRASH") || msgLabels.has("SPAM")) return false;
  }
  return tokens.every((tok) => matchesSingleToken(msg, tok));
}

export function appendPortalUrlToText(text: string, portalUrl: string | undefined): string {
  if (!portalUrl || portalUrl.trim() === "") return text;
  const trimmedUrl = portalUrl.trim();
  if (text.includes(trimmedUrl)) return text;
  return text.trim() === "" ? trimmedUrl : `${text}\n\nOpen portal: ${trimmedUrl}`;
}

export function appendPortalUrlToHtml(html: string | undefined, portalUrl: string | undefined): string | undefined {
  if (!html) return undefined;
  if (!portalUrl || portalUrl.trim() === "" || html.includes(portalUrl.trim())) return html;
  const safe = escapeHtml(portalUrl.trim());
  return `${html}<p><a href="${safe}">${safe}</a></p>`;
}
