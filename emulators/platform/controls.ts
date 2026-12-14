import type { GitHubFake } from "./github.ts";
import type { ProviderAnswer, ProviderCall, ProviderFake, ProviderUsage } from "./providers.ts";

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function stringMap(value: unknown): Readonly<Record<string, string>> | undefined {
  const rec = asRecord(value);
  if (rec === undefined) return undefined;
  const out: Record<string, string> = Object.create(null);
  for (const [k, v] of Object.entries(rec)) {
    if (typeof v === "string") out[k] = v;
  }
  return out;
}

function nullableStringMap(value: unknown): Readonly<Record<string, string | null>> | undefined {
  const rec = asRecord(value);
  if (rec === undefined) return undefined;
  const out: Record<string, string | null> = Object.create(null);
  for (const [k, v] of Object.entries(rec)) {
    if (typeof v === "string" || v === null) out[k] = v;
  }
  return out;
}

export function seedGithubWorld(active: GitHubFake, body: unknown) {
  const rec = asRecord(body) ?? {};
  const { world } = active;
  let users = 0;
  let repos = 0;
  let installations = 0;
  let pulls = 0;
  const tokens: Record<string, string> = Object.create(null);

  if (Array.isArray(rec.users)) {
    for (const raw of rec.users) {
      const u = asRecord(raw);
      if (u === undefined || typeof u.id !== "number" || typeof u.login !== "string") continue;
      if (world.accountById(u.id) === undefined && world.findAccount(u.login) === undefined) {
        const type = u.type === "Bot" ? "Bot" : "User";
        world.addUser({ id: u.id, login: u.login, type, ...(typeof u.nodeId === "string" ? { nodeId: u.nodeId } : {}) });
        users += 1;
      }
      tokens[u.login] = active.tokens.user(u.login);
    }
  }
  if (Array.isArray(rec.orgs)) {
    for (const raw of rec.orgs) {
      const o = asRecord(raw);
      if (o === undefined || typeof o.id !== "number" || typeof o.login !== "string") continue;
      if (world.accountById(o.id) === undefined && world.findAccount(o.login) === undefined) {
        world.addOrg({ id: o.id, login: o.login, ...(typeof o.nodeId === "string" ? { nodeId: o.nodeId } : {}) });
        users += 1;
      }
    }
  }
  if (Array.isArray(rec.repos)) {
    for (const raw of rec.repos) {
      const r = asRecord(raw);
      if (r === undefined || typeof r.id !== "number" || typeof r.owner !== "string" || typeof r.name !== "string") continue;
      const files = stringMap(r.files);
      const symlinks = stringMap(r.symlinks);
      if (world.findRepo(`${r.owner}/${r.name}`) === undefined) {
        world.addRepo({
          id: r.id,
          owner: r.owner,
          name: r.name,
          ...(typeof r.private === "boolean" ? { private: r.private } : {}),
          ...(typeof r.fork === "boolean" ? { fork: r.fork } : {}),
          ...(typeof r.defaultBranch === "string" ? { defaultBranch: r.defaultBranch } : {}),
          ...(typeof r.license === "string" ? { license: { spdx: r.license } } : {}),
          ...(files === undefined ? {} : { files }),
          ...(symlinks === undefined ? {} : { symlinks }),
        });
        repos += 1;
      }
    }
  }
  if (Array.isArray(rec.permissions)) {
    for (const raw of rec.permissions) {
      const p = asRecord(raw);
      if (p === undefined || typeof p.repo !== "string" || typeof p.login !== "string" || typeof p.permission !== "string") continue;
      if (p.permission === "admin" || p.permission === "maintain" || p.permission === "write" || p.permission === "triage" || p.permission === "read" || p.permission === "none") {
        world.setPermission(p.repo, p.login, p.permission);
      }
    }
  }
  if (Array.isArray(rec.installations)) {
    for (const raw of rec.installations) {
      const inst = asRecord(raw);
      if (inst === undefined || typeof inst.id !== "number" || typeof inst.account !== "string") continue;
      if (world.installation(inst.id) === undefined) {
        const repositories = inst.repositories === "all"
          ? "all" as const
          : Array.isArray(inst.repositories)
            ? inst.repositories.filter((item): item is string => typeof item === "string")
            : "all" as const;
        const permissions: Record<string, "read" | "write" | "admin"> = { metadata: "read", contents: "read", issues: "write", pull_requests: "write" };
        const rawPerms = asRecord(inst.permissions);
        if (rawPerms !== undefined) {
          for (const [k, v] of Object.entries(rawPerms)) {
            if (v === "read" || v === "write" || v === "admin") permissions[k] = v;
          }
        }
        world.addInstallation({ id: inst.id, account: inst.account, repositories, permissions });
        installations += 1;
      }
    }
  }
  if (Array.isArray(rec.commits)) {
    for (const raw of rec.commits) {
      const c = asRecord(raw);
      if (c === undefined || typeof c.repo !== "string") continue;
      const files = nullableStringMap(c.files);
      const symlinks = nullableStringMap(c.symlinks);
      world.addCommit(c.repo, {
        ...(typeof c.branch === "string" ? { branch: c.branch } : {}),
        ...(typeof c.author === "string" ? { author: c.author } : {}),
        ...(typeof c.message === "string" ? { message: c.message } : {}),
        ...(files === undefined ? {} : { files }),
        ...(symlinks === undefined ? {} : { symlinks }),
      });
    }
  }
  if (Array.isArray(rec.pulls)) {
    for (const raw of rec.pulls) {
      const pr = asRecord(raw);
      if (pr === undefined || typeof pr.repo !== "string" || typeof pr.author !== "string") continue;
      const files = nullableStringMap(pr.files);
      const branch = typeof pr.headRef === "string" ? pr.headRef : `pr-${pulls + 1}`;
      let headSha = typeof pr.headSha === "string" ? pr.headSha : undefined;
      if (headSha === undefined && files !== undefined) {
        headSha = world.addCommit(pr.repo, {
          branch,
          author: pr.author,
          message: typeof pr.title === "string" ? pr.title : `Commit for ${branch}`,
          files,
        });
      }
      world.addPull({
        repo: pr.repo,
        author: pr.author,
        ...(typeof pr.title === "string" ? { title: pr.title } : {}),
        ...(typeof pr.body === "string" ? { body: pr.body } : {}),
        headRef: branch,
        ...(headSha === undefined ? {} : { headSha }),
        ...(typeof pr.draft === "boolean" ? { draft: pr.draft } : {}),
        ...(typeof pr.mergeable === "boolean" ? { mergeable: pr.mergeable } : {}),
        ...(typeof pr.mergeableState === "string" ? { mergeableState: pr.mergeableState } : {}),
      });
      pulls += 1;
    }
  }
  const artifacts = Array.isArray(rec.artifacts) ? rec.artifacts.flatMap((raw) => {
    const a = asRecord(raw);
    const files = stringMap(a?.files);
    if (a === undefined || typeof a.repo !== "string" || typeof a.name !== "string" || files === undefined) return [];
    const artifact = world.addArtifact(a.repo, {
      name: a.name,
      files,
      ...(typeof a.runId === "number" ? { runId: a.runId } : {}),
      ...(typeof a.expiresAt === "string" ? { expiresAt: a.expiresAt } : {}),
    });
    return [{ id: artifact.id, name: artifact.name, runId: artifact.run.id }];
  }) : undefined;
  return {
    ok: true,
    seeded: { users, repos, installations, pulls },
    app: { id: active.app.id, slug: active.app.slug, botId: active.app.bot.id, clientId: active.app.clientId },
    tokens,
    ...(artifacts === undefined ? {} : { artifacts }),
  };
}

export function registerProviderReply(active: ProviderFake, body: unknown): number {
  const rec = asRecord(body) ?? {};
  const matchSub = asString(rec.match);
  const count = typeof rec.count === "number" && Number.isInteger(rec.count) && rec.count > 0 ? Math.min(rec.count, 50) : 1;
  const predicate = matchSub
    ? (call: ProviderCall) => call.messages.some((m) => m.content.includes(matchSub)) || call.system.includes(matchSub)
    : () => true;
  let answer: ProviderAnswer;
  if (typeof rec.failure === "string") {
    const failure = rec.failure;
    if (failure === "spendDenied") {
      answer = {
        failure: "spendDenied",
        ...(typeof rec.resetsAt === "string" ? { resetsAt: rec.resetsAt } : {}),
        ...(rec.status === 200 || rec.status === 400 ? { status: rec.status } : {}),
      };
    } else if (failure === "rateLimited") {
      answer = {
        failure: "rateLimited",
        ...(typeof rec.retryAfterSeconds === "number" ? { retryAfterSeconds: rec.retryAfterSeconds } : {}),
      };
    } else if (failure === "unavailable" || failure === "malformed" || failure === "timeout" || failure === "tooLarge") {
      answer = { failure };
    } else {
      answer = { failure: "unavailable" };
    }
  } else if (asRecord(rec.raw) !== undefined) {
    const raw = asRecord(rec.raw)!;
    answer = {
      raw: {
        status: typeof raw.status === "number" ? raw.status : 200,
        body: raw.body ?? "",
      },
    };
  } else {
    answer = {
      text: typeof rec.text === "string" ? rec.text : JSON.stringify(rec.text ?? {}),
      ...(typeof rec.model === "string" ? { model: rec.model } : {}),
      ...(typeof rec.stopReason === "string" ? { stopReason: rec.stopReason } : {}),
      ...(typeof rec.truncated === "boolean" ? { truncated: rec.truncated } : {}),
    };
  }
  const usageRec = asRecord(rec.usage);
  const usage: ProviderUsage = usageRec === undefined
    ? {}
    : {
        ...(typeof usageRec.input === "number" ? { input: usageRec.input } : {}),
        ...(typeof usageRec.output === "number" ? { output: usageRec.output } : {}),
        ...(typeof usageRec.cacheRead === "number" ? { cacheRead: usageRec.cacheRead } : {}),
        ...(typeof usageRec.cacheWrite === "number" ? { cacheWrite: usageRec.cacheWrite } : {}),
        ...(typeof usageRec.costMicro === "number" ? { costMicro: usageRec.costMicro } : {}),
        ...(typeof usageRec.costHeader === "string" ? { costHeader: usageRec.costHeader } : {}),
      };
  for (let i = 0; i < count; i += 1) active.reply(predicate, answer, usage);
  return count;
}
