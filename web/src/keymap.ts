export type Action = () => void;

const SEP = "\u0000";
const LEADER = "\\";
const NAMED: Record<string, string> = {
  leader: LEADER,
  enter: "Enter",
  cr: "Enter",
  esc: "Escape",
  space: " ",
  tab: "Tab",
};

export function parseSequence(notation: string): string[] {
  const keys: string[] = [];
  for (const m of notation.matchAll(/<([^>]+)>|./g)) {
    const name = m[1];
    if (name === undefined) {
      keys.push(m[0]);
    } else if (/^[CMcm]-./.test(name)) {
      keys.push(`${name[0]!.toUpperCase()}-${name.slice(2)}`);
    } else {
      keys.push(NAMED[name.toLowerCase()] ?? name);
    }
  }
  return keys;
}

export function eventToKey(e: KeyboardEvent): string | null {
  if (e.metaKey || ["Shift", "Control", "Alt", "Meta"].includes(e.key)) {
    return null;
  }
  if (e.ctrlKey) return `C-${e.key}`;
  if (e.altKey) return `M-${e.key}`;
  return e.key;
}

export class KeySequencer {
  private bindings = new Map<string, Action>();
  private prefixes = new Set<string>();
  private buffer: string[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    bindings: Record<string, Action>,
    private timeoutMs = 1000,
  ) {
    for (const [notation, action] of Object.entries(bindings)) {
      const keys = parseSequence(notation);
      this.bindings.set(keys.join(SEP), action);
      for (let i = 1; i < keys.length; i++) {
        this.prefixes.add(keys.slice(0, i).join(SEP));
      }
    }
  }

  get pending(): string {
    return this.buffer.join("");
  }

  reset() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.buffer = [];
  }

  /** Returns true if the key was consumed. */
  feed(key: string): boolean {
    clearTimeout(this.timer);
    this.buffer.push(key);
    const seq = this.buffer.join(SEP);
    const action = this.bindings.get(seq);

    if (this.prefixes.has(seq)) {
      this.timer = setTimeout(() => {
        this.reset();
        action?.();
      }, this.timeoutMs);
      return true;
    }
    if (action) {
      this.reset();
      action();
      return true;
    }
    const retry = this.buffer.length > 1;
    this.reset();
    return retry ? this.feed(key) : false;
  }
}
