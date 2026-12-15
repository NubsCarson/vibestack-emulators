export type Value =
  | { readonly kind: "variable"; readonly name: string }
  | { readonly kind: "literal"; readonly value: unknown }
  | { readonly kind: "list"; readonly values: ReadonlyArray<Value> }
  | { readonly kind: "object"; readonly fields: ReadonlyArray<readonly [string, Value]> };

export interface Directive { readonly name: string; readonly args: ReadonlyArray<readonly [string, Value]> }
export interface Location { readonly line: number; readonly column: number }

export type Selection =
  | { readonly kind: "field"; readonly alias: string | undefined; readonly name: string; readonly args: ReadonlyArray<readonly [string, Value]>; readonly directives: ReadonlyArray<Directive>; readonly selections: ReadonlyArray<Selection> | undefined; readonly at: Location }
  | { readonly kind: "inline"; readonly on: string | undefined; readonly directives: ReadonlyArray<Directive>; readonly selections: ReadonlyArray<Selection>; readonly at: Location }
  | { readonly kind: "spread"; readonly name: string; readonly directives: ReadonlyArray<Directive>; readonly at: Location };

export interface Operation { readonly name: string | undefined; readonly type: string; readonly variables: ReadonlyArray<{ readonly name: string; readonly fallback: Value | undefined }>; readonly selections: ReadonlyArray<Selection> }
interface Fragment { readonly on: string; readonly selections: ReadonlyArray<Selection> }
export interface Document { readonly operations: ReadonlyArray<Operation>; readonly fragments: ReadonlyMap<string, Fragment> }

interface Token { readonly kind: "punct" | "name" | "number" | "string"; readonly text: string; readonly value: unknown; readonly at: Location }

export class Syntax extends Error {}

const lexeme = /[\s,]+|#[^\n\r]*|(\.\.\.|[!$&():=@[\]{|}])|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|("""[\s\S]*?"""|"(?:[^"\\\n]|\\.)*")|([_A-Za-z][_0-9A-Za-z]*)/uy;

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  lexeme.lastIndex = 0;
  while (lexeme.lastIndex < source.length) {
    const start = lexeme.lastIndex;
    const found = lexeme.exec(source);
    const before = source.slice(0, start);
    const at = { line: before.split("\n").length, column: start - before.lastIndexOf("\n") };
    if (found === null) throw new Syntax(`Parse error on "${source[start] ?? ""}" at [${at.line}, ${at.column}]`);
    const [, punct, number, text, name] = found;
    if (punct !== undefined) tokens.push({ kind: "punct", text: punct, value: punct, at });
    else if (number !== undefined) tokens.push({ kind: "number", text: number, value: Number(number), at });
    else if (text !== undefined) tokens.push({ kind: "string", text, value: text.startsWith('"""') ? text.slice(3, -3).trim() : JSON.parse(text), at });
    else if (name !== undefined) tokens.push({ kind: "name", text: name, value: name, at });
  }
  return tokens;
}

class Parser {
  #index = 0;
  readonly tokens: ReadonlyArray<Token>;
  constructor(tokens: ReadonlyArray<Token>) {
    this.tokens = tokens;
  }

  #peek(): Token | undefined {
    return this.tokens[this.#index];
  }

  #take(text?: string): Token {
    const token = this.tokens[this.#index];
    if (token === undefined || (text !== undefined && token.text !== text)) throw new Syntax(`Parse error on "${token?.text ?? "end of query"}" (expected ${text ?? "a token"})${token === undefined ? "" : ` at [${token.at.line}, ${token.at.column}]`}`);
    this.#index += 1;
    return token;
  }

  #is(text: string): boolean {
    return this.#peek()?.text === text;
  }

  #name(): string {
    const token = this.#take();
    if (token.kind !== "name") throw new Syntax(`Parse error on "${token.text}" (expected a name) at [${token.at.line}, ${token.at.column}]`);
    return token.text;
  }

  document(): Document {
    const operations: Operation[] = [];
    const fragments = new Map<string, Fragment>();
    while (this.#peek() !== undefined) {
      if (this.#is("{")) operations.push({ name: undefined, type: "query", variables: [], selections: this.#selections() });
      else if (this.#is("fragment")) {
        this.#take();
        const name = this.#name();
        this.#take("on");
        const on = this.#name();
        this.#directives();
        fragments.set(name, { on, selections: this.#selections() });
      } else operations.push(this.#operation());
    }
    return { operations, fragments };
  }

  #operation(): Operation {
    const type = this.#name();
    const name = this.#peek()?.kind === "name" ? this.#name() : undefined;
    const variables: Array<{ name: string; fallback: Value | undefined }> = [];
    if (this.#is("(")) {
      this.#take("(");
      while (!this.#is(")")) {
        this.#take("$");
        const variable = this.#name();
        this.#take(":");
        this.#type();
        let fallback: Value | undefined;
        if (this.#is("=")) {
          this.#take("=");
          fallback = this.#value();
        }
        this.#directives();
        variables.push({ name: variable, fallback });
      }
      this.#take(")");
    }
    this.#directives();
    return { name, type, variables, selections: this.#selections() };
  }

  #type(): void {
    if (this.#is("[")) {
      this.#take("[");
      this.#type();
      this.#take("]");
    } else this.#name();
    if (this.#is("!")) this.#take("!");
  }

  #value(): Value {
    const token = this.#take();
    if (token.text === "$") return { kind: "variable", name: this.#name() };
    if (token.text === "[") {
      const values: Value[] = [];
      while (!this.#is("]")) values.push(this.#value());
      this.#take("]");
      return { kind: "list", values };
    }
    if (token.text === "{") {
      const fields: Array<readonly [string, Value]> = [];
      while (!this.#is("}")) {
        const name = this.#name();
        this.#take(":");
        fields.push([name, this.#value()]);
      }
      this.#take("}");
      return { kind: "object", fields };
    }
    if (token.kind === "name") return { kind: "literal", value: token.text === "true" ? true : token.text === "false" ? false : token.text === "null" ? null : token.text };
    if (token.kind === "punct") throw new Syntax(`Parse error on "${token.text}" at [${token.at.line}, ${token.at.column}]`);
    return { kind: "literal", value: token.value };
  }

  #arguments(): Array<readonly [string, Value]> {
    const args: Array<readonly [string, Value]> = [];
    if (!this.#is("(")) return args;
    this.#take("(");
    while (!this.#is(")")) {
      const name = this.#name();
      this.#take(":");
      args.push([name, this.#value()]);
    }
    this.#take(")");
    return args;
  }

  #directives(): Directive[] {
    const directives: Directive[] = [];
    while (this.#is("@")) {
      this.#take("@");
      directives.push({ name: this.#name(), args: this.#arguments() });
    }
    return directives;
  }

  #selections(): Selection[] {
    this.#take("{");
    const selections: Selection[] = [];
    while (!this.#is("}")) {
      const at = this.#peek()?.at ?? { line: 0, column: 0 };
      if (this.#is("...")) {
        this.#take("...");
        if (this.#is("on")) {
          this.#take("on");
          const on = this.#name();
          selections.push({ kind: "inline", on, directives: this.#directives(), selections: this.#selections(), at });
        } else if (this.#is("{") || this.#is("@")) selections.push({ kind: "inline", on: undefined, directives: this.#directives(), selections: this.#selections(), at });
        else selections.push({ kind: "spread", name: this.#name(), directives: this.#directives(), at });
        continue;
      }
      const first = this.#name();
      let alias: string | undefined, name = first;
      if (this.#is(":")) {
        this.#take(":");
        alias = first;
        name = this.#name();
      }
      const args = this.#arguments();
      const directives = this.#directives();
      selections.push({ kind: "field", alias, name, args, directives, selections: this.#is("{") ? this.#selections() : undefined, at });
    }
    this.#take("}");
    return selections;
  }
}

export function parseDocument(source: string): Document {
  return new Parser(tokenize(source)).document();
}

export function evaluateValue(value: Value, variables: Readonly<Record<string, unknown>>): unknown {
  switch (value.kind) {
    case "variable": return variables[value.name] ?? null;
    case "literal": return value.value;
    case "list": return value.values.map((entry) => evaluateValue(entry, variables));
    case "object": return Object.fromEntries(value.fields.map(([name, entry]) => [name, evaluateValue(entry, variables)]));
    default: {
      const _exhaustive: never = value;
      return _exhaustive;
    }
  }
}
