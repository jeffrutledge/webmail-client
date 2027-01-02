/** 0: conversations; 1: the message; 2: the reply being written under it. */
export type Pane = 0 | 1 | 2;

export interface WindowLayout {
  /** The message is shown (with a reply open, it may be hidden). */
  message: boolean;
  /** A reply is open under the message. */
  compose: boolean;
  /** The right-hand window focused last. */
  lastRight: 1 | 2;
}

const rightPanes = (layout: WindowLayout): Pane[] => [
  ...(layout.message || !layout.compose ? [1 as const] : []),
  ...(layout.compose ? [2 as const] : []),
];

/** The window a `Ctrl-w` command moves to from `from`, as in vim. */
export function moveWindow(
  from: Pane,
  key: string,
  layout: WindowLayout,
): Pane | undefined {
  const right = rightPanes(layout);
  const all: Pane[] = [0, ...right];
  let target: Pane | undefined;
  switch (key) {
    case "h":
      target = 0;
      break;
    case "l":
      if (from === 0) {
        target = right.includes(layout.lastRight) ? layout.lastRight : right[0];
      }
      break;
    case "j":
      if (from === 1 && right.includes(2)) target = 2;
      break;
    case "k":
      if (from === 2 && right.includes(1)) target = 1;
      break;
    case "w":
    case "W": {
      const i = all.indexOf(from);
      const step = key === "w" ? 1 : all.length - 1;
      target = all[(i + step) % all.length];
      break;
    }
  }
  return target === from ? undefined : target;
}
