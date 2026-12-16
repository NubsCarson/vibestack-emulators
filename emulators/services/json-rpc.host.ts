import * as emulate from "vibestack/emulate";

/** @throws {never} */
export const asRecord = (value: unknown) => emulate.asRecord(value);
/** @throws {never} */
export const asString = (value: unknown) => emulate.asString(value);
/** @throws {never} */
export const asNumber = (value: unknown) => emulate.asNumber(value);
/** @throws {never} */
export const asStringArray = (value: unknown) => emulate.asStringArray(value);
