// @vitest-environment happy-dom
import { expect, test } from "vitest";
import { prepareEmail } from "./emailHtml.ts";

const inlineImageUrl = (cid: string) =>
  cid === "logo@x" ? "/api/messages/m/attachments/a/image" : undefined;

const prepare = (html: string, allowRemote = false) => {
  const out = prepareEmail(html, { allowRemote, inlineImageUrl });
  const doc = new DOMParser().parseFromString(out.doc, "text/html");
  return { ...out, dom: doc };
};

const REMOTE_HTML = `
  <html><head>
    <link rel="stylesheet" href="https://evil.example/a.css">
    <link rel="dns-prefetch" href="//evil.example">
    <meta http-equiv="refresh" content="0;url=https://evil.example">
    <style>@import url(https://evil.example/b.css); .x { background: url('https://evil.example/c.png') }</style>
  </head><body background="https://evil.example/bg.png">
    <img id="remote" src="https://evil.example/p.gif">
    <img id="proto" src="//evil.example/p.gif">
    <img id="srcset" srcset="https://evil.example/1x.png 1x, https://evil.example/2x.png 2x">
    <img id="inline" src="cid:logo@x">
    <img id="unknown-cid" src="cid:missing@x">
    <img id="data" src="data:image/png;base64,AAAA">
    <img id="relative" src="/api/labels">
    <div id="styled" style="background-image: url(https://evil.example/d.png)">x</div>
    <a id="link" href="https://example.com/page" ping="https://evil.example/ping">link</a>
    <video id="video" poster="https://evil.example/poster.png"></video>
    <svg><image id="svgimg" href="https://evil.example/svg.png"/></svg>
    <script>alert(1)</script>
    <object data="https://evil.example/o.swf"></object><embed src="https://evil.example/e.swf">
  </body></html>`;

test("strips every remote reference when blocked", () => {
  const { doc, dom, remoteCount } = prepare(REMOTE_HTML);
  const withoutCsp = doc.replace(
    /<meta http-equiv="Content-Security-Policy"[^>]*>/,
    "",
  );
  expect(withoutCsp).not.toContain("evil.example");
  expect(remoteCount).toBeGreaterThanOrEqual(10);

  expect(dom.getElementById("inline")?.getAttribute("src")).toBe(
    "/api/messages/m/attachments/a/image",
  );
  expect(dom.getElementById("data")?.getAttribute("src")).toMatch(/^data:/);
  expect(dom.getElementById("unknown-cid")?.hasAttribute("src")).toBe(false);
  expect(dom.getElementById("relative")?.hasAttribute("src")).toBe(false);
  expect(dom.getElementById("link")?.getAttribute("href")).toBe(
    "https://example.com/page",
  );
  expect(dom.getElementById("link")?.getAttribute("rel")).toBe(
    "noopener noreferrer",
  );
  expect(dom.querySelector("script, object, embed")).toBeNull();
  expect(dom.querySelector('meta[http-equiv="refresh"]')).toBeNull();
});

test("injects a CSP that blocks remote loads", () => {
  const { dom } = prepare("<p>hi</p>");
  const csp = dom
    .querySelector('meta[http-equiv="Content-Security-Policy"]')
    ?.getAttribute("content");
  expect(csp).toContain("default-src 'none'");
  expect(csp).toContain("img-src 'self' data:;");
  expect(dom.head.firstElementChild?.getAttribute("http-equiv")).toBe(
    "Content-Security-Policy",
  );
});

test("keeps remote content when allowed, but still drops active content", () => {
  const { dom, remoteCount } = prepare(REMOTE_HTML, true);
  expect(remoteCount).toBe(prepare(REMOTE_HTML).remoteCount);
  expect(dom.getElementById("remote")?.getAttribute("src")).toBe(
    "https://evil.example/p.gif",
  );
  expect(dom.getElementById("srcset")?.hasAttribute("srcset")).toBe(true);
  expect(dom.querySelector('link[rel="stylesheet"]')).not.toBeNull();
  expect(dom.querySelector('link[rel="dns-prefetch"]')).toBeNull();
  expect(dom.getElementById("link")?.hasAttribute("ping")).toBe(false);
  expect(dom.querySelector("script, object, embed")).toBeNull();
  expect(
    dom
      .querySelector('meta[http-equiv="Content-Security-Policy"]')
      ?.getAttribute("content"),
  ).toContain("img-src 'self' data: https: http:");
});

test("plain emails report no remote content", () => {
  expect(prepare("<p>Hello</p>").remoteCount).toBe(0);
});
