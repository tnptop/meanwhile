// Source content is text. Never pass terminal control sequences through.
export function label(value: string): string {
  return value.replace(/[\p{Cc}\u2028\u2029]/gu, " ");
}

export function body(value: string): string {
  return value.split(/\r?\n/).map(line => "    " + label(line)).join("\n");
}
