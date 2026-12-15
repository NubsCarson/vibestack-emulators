export class Syntax extends Error {}
export const stringLiteral = (text: string): unknown => JSON.parse(text);
