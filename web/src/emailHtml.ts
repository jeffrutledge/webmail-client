export interface PrepareOptions {
  allowRemote: boolean;
  inlineImageUrl: (contentId: string) => string | undefined;
}

export interface PreparedEmail {
  doc: string;
  /** Remote references found, whether or not they were allowed. */
  remoteCount: number;
}

const CSP_BLOCKED =
  "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; font-src data:";
const CSP_ALLOWED =
  "default-src 'none'; img-src 'self' data: https: http:; style-src 'unsafe-inline' https: http:; font-src data: https: http:; media-src https: http:";

const BASE_STYLE = `
  body { margin: 16px; font: 14px/1.5 system-ui, sans-serif; color: #202124; background: #fff; word-wrap: break-word; }
  pre.plain { white-space: pre-wrap; font: inherit; margin: 0; }
  img { max-width: 100%; height: auto; }
`;

const ALWAYS_REMOVE =
  "script, noscript, iframe, frame, frameset, object, embed, applet, base, meta[http-equiv], portal";
const URL_ATTRS = [
  "src",
  "srcset",
  "background",
  "poster",
  "href",
  "xlink:href",
];
const NAVIGATION_TAGS = new Set(["a", "area"]);

export interface ContentColors {
  bg: string;
  fg: string;
  link: string;
  muted: string;
  border: string;
}

const CONTENT_VARS: Record<keyof ContentColors, string> = {
  bg: "--content-bg",
  fg: "--content-fg",
  link: "--content-link",
  muted: "--content-muted",
  border: "--content-border",
};

export function readContentColors(root: Element): ContentColors {
  const style = getComputedStyle(root);
  const read = (name: string) => style.getPropertyValue(name).trim();
  return Object.fromEntries(
    Object.entries(CONTENT_VARS).map(([k, v]) => [k, read(v)]),
  ) as unknown as ContentColors;
}

/**
 * Overrides an email's own colors with the theme's. The `:not(#id)` chain
 * raises specificity above typical `!important` rules in email stylesheets.
 */
export function themedEmailCss(c: ContentColors): string {
  const all = "body *:not(#_t1):not(#_t2)";
  return `
    html, body { background: ${c.bg} !important; color: ${c.fg} !important; }
    ${all} {
      background-color: transparent !important;
      color: inherit !important;
      border-color: ${c.border} !important;
    }
    a:not(#_t1):not(#_t2), a ${all} { color: ${c.link} !important; }
    blockquote:not(#_t1):not(#_t2), .gmail_quote:not(#_t1):not(#_t2) {
      color: ${c.muted} !important;
    }
  `;
}

type UrlKind = "cid" | "keep" | "remote" | "drop";

function classify(url: string): UrlKind {
  const u = url.trim().toLowerCase();
  if (u.startsWith("cid:")) return "cid";
  if (u.startsWith("data:") || u.startsWith("#") || u === "") return "keep";
  if (/^(https?:)?\/\//.test(u)) return "remote";
  return "drop";
}

export function escapeHtml(s: string): string {
  return s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
}

export function textToHtml(text: string): string {
  return `<pre class="plain">${escapeHtml(text)}</pre>`;
}

/**
 * Rewrites email HTML so that, unless allowed, nothing is fetched from the
 * network: remote URLs are stripped here, and the injected CSP blocks anything
 * this misses. `cid:` references are pointed at the backend's inline image route.
 */
export function prepareEmail(
  html: string,
  opts: PrepareOptions,
): PreparedEmail {
  const doc = new DOMParser().parseFromString(html, "text/html");
  let remoteCount = 0;

  const rewrite = (url: string): string | null => {
    switch (classify(url)) {
      case "keep":
        return url;
      case "cid":
        return opts.inlineImageUrl(url.trim().slice(4)) ?? null;
      case "remote":
        remoteCount++;
        return opts.allowRemote ? url : null;
      case "drop":
        return null;
    }
  };

  const rewriteCss = (css: string): string =>
    css.replace(
      /@import[^;]*;?|url\(\s*(['"]?)(.*?)\1\s*\)/gi,
      (match, _q, url: string | undefined) => {
        if (url === undefined) {
          remoteCount++;
          return opts.allowRemote ? match : "";
        }
        const next = rewrite(url);
        return next === null ? "none" : `url("${next.replace(/"/g, "%22")}")`;
      },
    );

  doc.querySelectorAll(ALWAYS_REMOVE).forEach((el) => el.remove());
  doc.querySelectorAll("link").forEach((link) => {
    const isStylesheet = /(^|\s)stylesheet(\s|$)/i.test(link.rel);
    const href = link.getAttribute("href") ?? "";
    if (!isStylesheet || classify(href) !== "remote") {
      link.remove();
      return;
    }
    remoteCount++;
    if (!opts.allowRemote) link.remove();
  });

  for (const el of doc.querySelectorAll("*")) {
    el.removeAttribute("ping");
    for (const attr of URL_ATTRS) {
      const value = el.getAttribute(attr);
      if (value === null) continue;
      if (attr === "href" && NAVIGATION_TAGS.has(el.localName)) continue;
      if (attr === "srcset") {
        const urls = value
          .split(",")
          .map((c) => c.trim().split(/\s+/)[0] ?? "");
        const kinds = urls.map(classify);
        if (kinds.every((k) => k === "keep")) continue;
        if (
          kinds.includes("remote") &&
          opts.allowRemote &&
          !kinds.includes("drop")
        ) {
          continue;
        }
        if (kinds.includes("remote")) remoteCount++;
        el.removeAttribute(attr);
        continue;
      }
      const next = rewrite(value);
      if (next === null) el.removeAttribute(attr);
      else if (next !== value) el.setAttribute(attr, next);
    }
    const style = el.getAttribute("style");
    if (style) el.setAttribute("style", rewriteCss(style));
  }
  doc.querySelectorAll("style").forEach((s) => {
    s.textContent = rewriteCss(s.textContent ?? "");
  });
  doc.querySelectorAll("a[href], area[href]").forEach((a) => {
    a.setAttribute("rel", "noopener noreferrer");
  });

  const head = doc.head;
  const add = (tag: string, attrs: Record<string, string>, text?: string) => {
    const el = doc.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    if (text) el.textContent = text;
    return el;
  };
  head.prepend(
    add("meta", {
      "http-equiv": "Content-Security-Policy",
      content: opts.allowRemote ? CSP_ALLOWED : CSP_BLOCKED,
    }),
    add("meta", { name: "referrer", content: "no-referrer" }),
    add("base", { target: "_blank" }),
    add("style", {}, BASE_STYLE),
  );

  return {
    doc: `<!doctype html>${doc.documentElement.outerHTML}`,
    remoteCount,
  };
}
