export class RedisError extends Error {}

class Table {
  readonly entries = new Map<Value, Value>();
  get(key: Value): Value { return this.entries.get(key); }
  set(key: Value, value: Value) {
    if (value === undefined) this.entries.delete(key);
    else this.entries.set(key, value);
  }
  get length() {
    let size = 0;
    while (this.entries.get(size + 1) !== undefined) size += 1;
    return size;
  }
}

type Builtin = (args: Value[]) => Value;
type Value = undefined | boolean | number | string | Table | Builtin;
type Expr =
  | { k: "const"; v: Value }
  | { k: "name"; name: string }
  | { k: "index"; of: Expr; key: Expr }
  | { k: "call"; fn: Expr; args: Expr[] }
  | { k: "table"; fields: { key?: Expr; value: Expr }[] }
  | { k: "bin"; op: string; a: Expr; b: Expr }
  | { k: "un"; op: string; a: Expr };
type Stat =
  | { k: "local"; names: string[]; values: Expr[] }
  | { k: "assign"; targets: Expr[]; values: Expr[] }
  | { k: "call"; call: Expr }
  | { k: "if"; arms: { test: Expr; body: Stat[] }[]; other: Stat[] }
  | { k: "for"; name: string; from: Expr; to: Expr; step?: Expr; body: Stat[] }
  | { k: "each"; index: string; item: string; list: Expr; body: Stat[] }
  | { k: "do"; body: Stat[] }
  | { k: "return"; values: Expr[] }
  | { k: "break" };
type Token = { t: "name" | "num" | "str" | "op" | "eof"; v: string };
type Signal = undefined | "break" | { value: Value };
export type Script = readonly Stat[];
export type Reply = null | number | string | { ok: string } | readonly Reply[];

const globals = new Set(["KEYS", "ARGV", "redis", "tonumber", "tostring", "type", "math"]);
const reserved = new Set(["and", "break", "do", "else", "elseif", "end", "false", "for", "function", "goto", "if", "in", "local", "nil", "not", "or", "repeat", "return", "then", "true", "until", "while"]);
const binary: Readonly<Record<string, readonly [number, number]>> = {
  or: [1, 1], and: [2, 2], "<": [3, 3], ">": [3, 3], "<=": [3, 3], ">=": [3, 3], "~=": [3, 3], "==": [3, 3],
  "..": [5, 4], "+": [6, 6], "-": [6, 6], "*": [7, 7], "/": [7, 7], "%": [7, 7], "^": [10, 9],
};
const tokenPattern = /\s+|--\[(=*)\[[\s\S]*?\]\1\]|--[^\n]*|([A-Za-z_]\w*)|(0[xX][0-9a-fA-F]+|\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)|("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')|\[(=*)\[([\s\S]*?)\]\5\]|(\.\.\.|\.\.|==|~=|<=|>=|[-+*/%^#<>=(){}[\];:,.])/y;
const escapes: Readonly<Record<string, string>> = { n: "\n", t: "\t", r: "\r", a: "\x07", b: "\b", f: "\f", v: "\v" };

const refuse = (message: string): never => { throw new RedisError("ERR Unsupported script for the emulator sandbox: " + message); };
const replyLimit = 262_144;
const fail = (message: string): never => { throw new RedisError("ERR user_script: " + message); };

function lex(source: string): Token[] {
  const tokens: Token[] = [];
  tokenPattern.lastIndex = 0;
  while (tokenPattern.lastIndex < source.length) {
    const at = tokenPattern.lastIndex;
    const found = tokenPattern.exec(source);
    if (found === null) return refuse(`unexpected character at offset ${at}`);
    if (found[2] !== undefined) tokens.push({ t: "name", v: found[2] });
    else if (found[3] !== undefined) tokens.push({ t: "num", v: found[3] });
    else if (found[4] !== undefined) tokens.push({ t: "str", v: found[4].slice(1, -1).replace(/\\(\d{1,3}|.)/g, (_, code: string) => /\d/.test(code) ? String.fromCharCode(Number(code)) : escapes[code] ?? code) });
    else if (found[6] !== undefined) tokens.push({ t: "str", v: found[6].replace(/^\n/, "") });
    else if (found[7] !== undefined) tokens.push({ t: "op", v: found[7] });
  }
  tokens.push({ t: "eof", v: "" });
  return tokens;
}

export function compileScript(source: string): Script {
  const tokens = lex(source);
  let at = 0;
  let depth = 0;
  const scopes: Set<string>[] = [];
  const peek = () => tokens[at];
  const is = (v: string) => (peek().t === "op" || peek().t === "name") && peek().v === v;
  const take = (v: string) => is(v) ? (at += 1, true) : false;
  const expect = (v: string) => { if (!take(v)) refuse(`expected '${v}' near '${peek().v || "<eof>"}'`); };
  const name = () => {
    const token = peek();
    if (token.t !== "name" || reserved.has(token.v)) return refuse(`expected a name near '${token.v || "<eof>"}'`);
    at += 1;
    return token.v;
  };
  const known = (id: string) => scopes.some((scope) => scope.has(id));
  const scoped = <T>(names: readonly string[], body: () => T): T => {
    scopes.push(new Set(names));
    try { return body(); } finally { scopes.pop(); }
  };
  const list = (item: () => Expr) => {
    const items = [item()];
    while (take(",")) items.push(item());
    return items;
  };

  function primary(): Expr {
    if (take("(")) {
      const inner = expression();
      expect(")");
      return inner;
    }
    const id = name();
    if (!known(id) && !globals.has(id)) refuse(`global '${id}' is not available`);
    return { k: "name", name: id };
  }

  function suffixed(): Expr {
    let expr = primary();
    for (;;) {
      if (take(".")) expr = { k: "index", of: expr, key: { k: "const", v: name() } };
      else if (take("[")) {
        expr = { k: "index", of: expr, key: expression() };
        expect("]");
      } else if (take("(")) {
        expr = { k: "call", fn: expr, args: is(")") ? [] : list(expression) };
        expect(")");
      } else if (peek().t === "str") expr = { k: "call", fn: expr, args: [simple()] };
      else if (is("{")) expr = { k: "call", fn: expr, args: [simple()] };
      else if (is(":")) return refuse("method calls are not supported");
      else return expr;
    }
  }

  function simple(): Expr {
    const token = peek();
    if (token.t === "num") { at += 1; return { k: "const", v: Number(token.v) }; }
    if (token.t === "str") { at += 1; return { k: "const", v: token.v }; }
    if (take("nil")) return { k: "const", v: undefined };
    if (take("true")) return { k: "const", v: true };
    if (take("false")) return { k: "const", v: false };
    if (take("{")) {
      const fields: { key?: Expr; value: Expr }[] = [];
      while (!take("}")) {
        if (take("[")) {
          const key = expression();
          expect("]");
          expect("=");
          fields.push({ key, value: expression() });
        } else if (peek().t === "name" && tokens[at + 1].v === "=" && tokens[at + 1].t === "op") {
          const key: Expr = { k: "const", v: name() };
          expect("=");
          fields.push({ key, value: expression() });
        } else fields.push({ value: expression() });
        if (!take(",") && !take(";")) {
          expect("}");
          break;
        }
      }
      return { k: "table", fields };
    }
    if (is("function") || is("...")) return refuse("functions and varargs are not supported");
    return suffixed();
  }

  function expression(limit = 0): Expr {
    depth += 1;
    if (depth > 200) refuse("expression nesting is too deep");
    let expr: Expr;
    const unary = ["not", "-", "#"].find((op) => is(op));
    if (unary !== undefined) {
      at += 1;
      expr = { k: "un", op: unary, a: expression(8) };
    } else expr = simple();
    for (;;) {
      const token = peek();
      const op = token.t === "op" || token.t === "name" ? token.v : "";
      const priority = Object.hasOwn(binary, op) ? binary[op] : undefined;
      if (priority === undefined || priority[0] <= limit) break;
      at += 1;
      expr = { k: "bin", op, a: expr, b: expression(priority[1]) };
    }
    depth -= 1;
    return expr;
  }

  function block(names: readonly string[] = []): Stat[] {
    return scoped(names, () => {
      const body: Stat[] = [];
      while (!["end", "else", "elseif", "until"].some(is) && peek().t !== "eof") {
        if (take(";")) continue;
        if (take("return")) {
          body.push({ k: "return", values: ["end", "else", "elseif", ";"].some(is) || peek().t === "eof" ? [] : list(expression) });
          take(";");
          if (!["end", "else", "elseif", "until"].some(is) && peek().t !== "eof") refuse("'return' must be the last statement in a block");
          break;
        }
        body.push(statement());
      }
      return body;
    });
  }

  function statement(): Stat {
    if (take("break")) return { k: "break" };
    if (take("do")) {
      const body = block();
      expect("end");
      return { k: "do", body };
    }
    if (take("if")) {
      const arms: { test: Expr; body: Stat[] }[] = [];
      let other: Stat[] = [];
      do {
        const test = expression();
        expect("then");
        arms.push({ test, body: block() });
      } while (take("elseif"));
      if (take("else")) other = block();
      expect("end");
      return { k: "if", arms, other };
    }
    if (take("for")) {
      const first = name();
      if (take("=")) {
        const from = expression();
        expect(",");
        const to = expression();
        const step = take(",") ? expression() : undefined;
        expect("do");
        const body = block([first]);
        expect("end");
        return { k: "for", name: first, from, to, step, body };
      }
      expect(",");
      const item = name();
      expect("in");
      expect("ipairs");
      expect("(");
      const source = expression();
      expect(")");
      expect("do");
      const body = block([first, item]);
      expect("end");
      return { k: "each", index: first, item, list: source, body };
    }
    if (take("local")) {
      if (is("function")) return refuse("functions are not supported");
      const names = [name()];
      while (take(",")) names.push(name());
      const values = take("=") ? list(expression) : [];
      for (const id of names) scopes[scopes.length - 1].add(id);
      return { k: "local", names, values };
    }
    if (["while", "repeat", "function", "goto"].some(is)) return refuse(`'${peek().v}' is not supported`);
    const first = suffixed();
    if (is("=") || is(",")) {
      const targets = [first];
      while (take(",")) targets.push(suffixed());
      for (const target of targets) {
        if (target.k === "name" && !known(target.name)) refuse(`cannot create global variable '${target.name}'`);
        if (target.k !== "name" && target.k !== "index") refuse("cannot assign to this expression");
      }
      expect("=");
      return { k: "assign", targets, values: list(expression) };
    }
    if (first.k !== "call") return refuse("syntax error near '" + (peek().v || "<eof>") + "'");
    return { k: "call", call: first };
  }

  const program = block();
  if (peek().t !== "eof") refuse(`unexpected '${peek().v}'`);
  return program;
}

const numberText = (value: number) => Number.isInteger(value) && Math.abs(value) < 1e15 ? String(value) : String(Number(value.toPrecision(14)));
const toNumber = (value: Value): number | undefined => {
  if (typeof value === "number") return value;
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  return /^-?(?:0[xX][0-9a-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)$/.test(text) ? Number(text) : undefined;
};
const typeOf = (value: Value) => value === undefined ? "nil" : value instanceof Table ? "table" : typeof value === "function" ? "function" : typeof value;
const truthy = (value: Value) => value !== undefined && value !== false;

function toLua(reply: unknown): Value {
  if (reply === null || reply === undefined) return false;
  if (typeof reply === "number" || typeof reply === "string") return reply;
  const table = new Table();
  if (Array.isArray(reply)) reply.forEach((item, index) => table.set(index + 1, toLua(item)));
  else if (typeof reply === "object" && "ok" in reply && typeof reply.ok === "string") table.set("ok", reply.ok);
  return table;
}

function fromLua(value: Value, room = { left: replyLimit }): Reply {
  if ((room.left -= typeof value === "string" ? value.length + 1 : 1) < 0) return fail("string length exceeds the emulator limit");
  if (typeof value === "number") return Math.trunc(value);
  if (typeof value === "string") return value;
  if (value === true) return 1;
  if (!(value instanceof Table)) return null;
  const err = value.get("err");
  if (typeof err === "string") throw new RedisError(err);
  const ok = value.get("ok");
  if (typeof ok === "string") return { ok };
  return Array.from({ length: value.length }, (_, index) => fromLua(value.get(index + 1), room));
}

export function runScript(script: Script, keys: readonly string[], argv: readonly string[], call: (args: string[]) => unknown): Reply {
  let budget = 100_000;
  const tick = () => { if ((budget -= 1) < 0) fail("script exceeded the emulator step budget"); };
  const tableOf = (items: readonly string[]) => {
    const table = new Table();
    items.forEach((item, index) => table.set(index + 1, item));
    return table;
  };
  const numeric = (fn: (...values: number[]) => number) => (args: Value[]) => {
    const values = args.map(toNumber);
    if (values.length === 0 || values.some((value) => value === undefined)) return fail("bad argument to a math function (number expected)");
    return fn(...values as number[]);
  };
  const redisCall = (guarded: boolean): Builtin => (args) => {
    if (args.length === 0) fail("Please specify at least one argument for this redis lib call");
    const words = args.map((arg) => typeof arg === "number" ? numberText(arg) : typeof arg === "string" ? arg : fail("Lua redis lib command arguments must be strings or integers"));
    try {
      return toLua(call(words));
    } catch (error) {
      if (!guarded || !(error instanceof RedisError)) throw error;
      const table = new Table();
      table.set("err", error.message);
      return table;
    }
  };
  const library = (entries: Record<string, Builtin>) => {
    const table = new Table();
    for (const [key, fn] of Object.entries(entries)) table.set(key, fn);
    return table;
  };
  const builtins = new Map<string, Value>([
    ["KEYS", tableOf(keys)], ["ARGV", tableOf(argv)],
    ["redis", library({ call: redisCall(false), pcall: redisCall(true) })],
    ["tonumber", (args) => toNumber(args[0])],
    ["tostring", (args) => typeof args[0] === "number" ? numberText(args[0]) : typeof args[0] === "string" ? args[0] : typeof args[0] === "boolean" ? String(args[0]) : typeOf(args[0])],
    ["type", (args) => typeOf(args[0])],
    ["math", library({ floor: numeric(Math.floor), ceil: numeric(Math.ceil), abs: numeric(Math.abs), min: numeric(Math.min), max: numeric(Math.max) })],
  ]);
  type Scope = { vars: Map<string, Value>; parent?: Scope };
  const owner = (scope: Scope | undefined, id: string): Scope | undefined => scope === undefined || scope.vars.has(id) ? scope : owner(scope.parent, id);

  const arithmetic = (op: string, a: Value, b: Value): Value => {
    const x = toNumber(a);
    const y = toNumber(b);
    if (x === undefined || y === undefined) return fail(`attempt to perform arithmetic on a ${typeOf(x === undefined ? a : b)} value`);
    return op === "+" ? x + y : op === "-" ? x - y : op === "*" ? x * y : op === "/" ? x / y : op === "%" ? x - Math.floor(x / y) * y : x ** y;
  };
  const compare = (op: string, a: Value, b: Value): boolean => {
    if (!((typeof a === "number" && typeof b === "number") || (typeof a === "string" && typeof b === "string"))) return fail(`attempt to compare ${typeOf(a)} with ${typeOf(b)}`);
    return op === "<" ? a < b : op === ">" ? a > b : op === "<=" ? a <= b : a >= b;
  };

  function evaluate(expr: Expr, scope: Scope): Value {
    tick();
    switch (expr.k) {
      case "const": return expr.v;
      case "name": return owner(scope, expr.name)?.vars.get(expr.name) ?? builtins.get(expr.name);
      case "index": {
        const of = evaluate(expr.of, scope);
        if (!(of instanceof Table)) return fail(`attempt to index a ${typeOf(of)} value`);
        return of.get(evaluate(expr.key, scope));
      }
      case "call": {
        const fn = evaluate(expr.fn, scope);
        if (typeof fn !== "function") return fail(`attempt to call a ${typeOf(fn)} value`);
        return fn(expr.args.map((arg) => evaluate(arg, scope)));
      }
      case "table": {
        const table = new Table();
        let position = 1;
        for (const field of expr.fields) {
          const value = evaluate(field.value, scope);
          if (field.key === undefined) table.set(position++, value);
          else table.set(evaluate(field.key, scope), value);
        }
        return table;
      }
      case "un": {
        const a = evaluate(expr.a, scope);
        if (expr.op === "not") return !truthy(a);
        if (expr.op === "-") return arithmetic("-", 0, a);
        if (typeof a === "string") return a.length;
        return a instanceof Table ? a.length : fail(`attempt to get length of a ${typeOf(a)} value`);
      }
      case "bin": {
        const a = evaluate(expr.a, scope);
        if (expr.op === "and") return truthy(a) ? evaluate(expr.b, scope) : a;
        if (expr.op === "or") return truthy(a) ? a : evaluate(expr.b, scope);
        const b = evaluate(expr.b, scope);
        if (expr.op === "==") return a === b;
        if (expr.op === "~=") return a !== b;
        if (expr.op === "..") {
          const text = (value: Value) => typeof value === "number" ? numberText(value) : typeof value === "string" ? value : fail(`attempt to concatenate a ${typeOf(value)} value`);
          const joined = text(a) + text(b);
          return joined.length > replyLimit ? fail("string length exceeds the emulator limit") : joined;
        }
        return ["<", ">", "<=", ">="].includes(expr.op) ? compare(expr.op, a, b) : arithmetic(expr.op, a, b);
      }
    }
  }

  function assign(target: Expr, value: Value, scope: Scope) {
    if (target.k === "name") {
      const found = owner(scope, target.name);
      if (found === undefined) return fail(`Script attempted to create global variable '${target.name}'`);
      found.vars.set(target.name, value);
    } else if (target.k === "index") {
      const of = evaluate(target.of, scope);
      if (!(of instanceof Table)) return fail(`attempt to index a ${typeOf(of)} value`);
      const key = evaluate(target.key, scope);
      if (key === undefined) return fail("table index is nil");
      of.set(key, value);
    }
  }

  function execute(body: readonly Stat[], parent: Scope | undefined, names: Readonly<Record<string, Value>> = {}): Signal {
    const scope: Scope = { vars: new Map(Object.entries(names)), parent };
    for (const stat of body) {
      tick();
      switch (stat.k) {
        case "local": {
          const values = stat.values.map((value) => evaluate(value, scope));
          stat.names.forEach((id, index) => scope.vars.set(id, values[index]));
          break;
        }
        case "assign": {
          const values = stat.values.map((value) => evaluate(value, scope));
          stat.targets.forEach((target, index) => assign(target, values[index], scope));
          break;
        }
        case "call": evaluate(stat.call, scope); break;
        case "return": return { value: stat.values.length === 0 ? undefined : evaluate(stat.values[0], scope) };
        case "break": return "break";
        case "do": {
          const signal = execute(stat.body, scope);
          if (signal !== undefined) return signal;
          break;
        }
        case "if": {
          const arm = stat.arms.find((one) => truthy(evaluate(one.test, scope)));
          const signal = execute(arm === undefined ? stat.other : arm.body, scope);
          if (signal !== undefined) return signal;
          break;
        }
        case "for": {
          const [from, to, step] = [stat.from, stat.to, stat.step ?? { k: "const", v: 1 } as Expr].map((part) => toNumber(evaluate(part, scope)));
          if (from === undefined || to === undefined || step === undefined) return fail("'for' initial value, limit and step must be numbers");
          if (step === 0) return fail("'for' step is zero");
          for (let index = from; step > 0 ? index <= to : index >= to; index += step) {
            tick();
            const signal = execute(stat.body, scope, { [stat.name]: index });
            if (signal === "break") break;
            if (signal !== undefined) return signal;
          }
          break;
        }
        case "each": {
          const source = evaluate(stat.list, scope);
          if (!(source instanceof Table)) return fail(`bad argument #1 to 'ipairs' (table expected, got ${typeOf(source)})`);
          for (let index = 1; source.get(index) !== undefined; index += 1) {
            tick();
            const signal = execute(stat.body, scope, { [stat.index]: index, [stat.item]: source.get(index) });
            if (signal === "break") break;
            if (signal !== undefined) return signal;
          }
          break;
        }
      }
    }
    return undefined;
  }

  const signal = execute(script, undefined);
  return fromLua(typeof signal === "object" ? signal.value : undefined);
}
