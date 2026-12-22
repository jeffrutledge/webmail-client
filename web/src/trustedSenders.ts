const KEY = "trustedImageSenders";

export function loadTrustedSenders(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(KEY) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

export function saveTrustedSenders(senders: Set<string>) {
  localStorage.setItem(KEY, JSON.stringify([...senders].sort()));
}
