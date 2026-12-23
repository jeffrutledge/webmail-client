import type { OAuth2Client } from "google-auth-library";
import { parseAddressList, type Address } from "./addresses.js";
import type { Contact } from "./api-types.js";
import { CONTACTS_SCOPE, OTHER_CONTACTS_SCOPE } from "./auth.js";
import type { GmailApi } from "./gmail.js";
import type { Store } from "./store.js";

export interface ContactSource {
  list(): Promise<Contact[]>;
}

export interface PeopleApi {
  /** Saved contacts and "other contacts"; empty when not permitted. */
  contacts(): Promise<{ saved: Address[]; other: Address[] }>;
}

interface WeightedAddress extends Address {
  weight: number;
}

const WEIGHT = { saved: 6, other: 2, sentTo: 3, receivedFrom: 1 };
const AUTOMATED =
  /^(no-?reply|do-?not-?reply|notifications?|mailer-daemon|postmaster|bounces?)([+@.-]|$)/i;

export function rankContacts(entries: WeightedAddress[]): Contact[] {
  const byEmail = new Map<
    string,
    { email: string; weight: number; names: Map<string, number> }
  >();
  for (const { name, email, weight } of entries) {
    const key = email.toLowerCase();
    if (AUTOMATED.test(key)) continue;
    const entry = byEmail.get(key) ?? {
      email: key,
      weight: 0,
      names: new Map(),
    };
    entry.weight += weight;
    const cleanName = name.trim();
    if (cleanName && cleanName.toLowerCase() !== key) {
      entry.names.set(cleanName, (entry.names.get(cleanName) ?? 0) + weight);
    }
    byEmail.set(key, entry);
  }
  return [...byEmail.values()]
    .sort((a, b) => b.weight - a.weight || a.email.localeCompare(b.email))
    .map(({ email, names }) => ({
      name: [...names].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "",
      email,
    }));
}

export function createContacts({
  gmail,
  people,
  ttlMs = 60 * 60 * 1000,
  sentLimit = 300,
  receivedLimit = 200,
}: {
  gmail: Pick<GmailApi, "messageHeaders">;
  people?: PeopleApi;
  ttlMs?: number;
  sentLimit?: number;
  receivedLimit?: number;
}): ContactSource {
  let cache: { at: number; value: Promise<Contact[]> } | undefined;

  const quietly = async <T>(what: string, p: Promise<T>, fallback: T) => {
    try {
      return await p;
    } catch (err) {
      console.warn(`contacts: ${what} failed:`, String(err));
      return fallback;
    }
  };

  const load = async (): Promise<Contact[]> => {
    const [google, sent, received] = await Promise.all([
      people
        ? quietly("People API", people.contacts(), { saved: [], other: [] })
        : { saved: [], other: [] },
      quietly(
        "sent mail",
        gmail.messageHeaders("in:sent", sentLimit, ["To", "Cc"]),
        [],
      ),
      quietly(
        "received mail",
        gmail.messageHeaders(
          "-in:sent -in:chats -category:promotions -category:social -category:updates -category:forums",
          receivedLimit,
          ["From"],
        ),
        [],
      ),
    ]);
    const weighted = (list: Address[], weight: number) =>
      list.map((a) => ({ ...a, weight }));
    return rankContacts([
      ...weighted(google.saved, WEIGHT.saved),
      ...weighted(google.other, WEIGHT.other),
      ...sent.flatMap((h) =>
        weighted(
          parseAddressList(`${h.to ?? ""}, ${h.cc ?? ""}`),
          WEIGHT.sentTo,
        ),
      ),
      ...received.flatMap((h) =>
        weighted(parseAddressList(h.from ?? ""), WEIGHT.receivedFrom),
      ),
    ]);
  };

  return {
    list() {
      if (!cache || Date.now() - cache.at > ttlMs) {
        const value = load();
        cache = { at: Date.now(), value };
        value.catch(() => (cache = undefined));
      }
      return cache.value;
    },
  };
}

interface Person {
  names?: { displayName?: string }[];
  emailAddresses?: { value?: string }[];
}

const toAddresses = (people: Person[] = []): Address[] =>
  people.flatMap((p) => {
    const name = p.names?.[0]?.displayName ?? "";
    return (p.emailAddresses ?? []).flatMap((e) =>
      e.value ? [{ name, email: e.value }] : [],
    );
  });

const PEOPLE = "https://people.googleapis.com/v1";
const MAX_PAGES = 10;

export class GooglePeople implements PeopleApi {
  constructor(
    private auth: Pick<OAuth2Client, "request">,
    private store: Store,
  ) {}

  private async all(
    path: string,
    params: Record<string, string>,
    key: "connections" | "otherContacts",
  ): Promise<Address[]> {
    const out: Address[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const search = new URLSearchParams({ ...params, pageSize: "1000" });
      if (pageToken) search.set("pageToken", pageToken);
      const res = await this.auth.request<
        { nextPageToken?: string } & Partial<Record<typeof key, Person[]>>
      >({ url: `${PEOPLE}${path}?${search}` });
      out.push(...toAddresses(res.data[key]));
      pageToken = res.data.nextPageToken;
      if (!pageToken) break;
    }
    return out;
  }

  async contacts() {
    const granted = new Set(
      ((await this.store.read()).tokens?.scope ?? "").split(" "),
    );
    const [saved, other] = await Promise.all([
      granted.has(CONTACTS_SCOPE)
        ? this.all(
            "/people/me/connections",
            { personFields: "names,emailAddresses" },
            "connections",
          )
        : [],
      granted.has(OTHER_CONTACTS_SCOPE)
        ? this.all(
            "/otherContacts",
            { readMask: "names,emailAddresses" },
            "otherContacts",
          )
        : [],
    ]);
    return { saved, other };
  }
}
