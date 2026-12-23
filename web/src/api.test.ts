import { afterEach, expect, test, vi } from "vitest";
import { api } from "./api.ts";

afterEach(() => vi.unstubAllGlobals());

test("identical GETs in flight share one request", async () => {
  const fetchMock = vi.fn(
    async () => new Response(JSON.stringify([]), { status: 200 }),
  );
  vi.stubGlobal("fetch", fetchMock);
  const [a, b] = await Promise.all([api.labels(), api.labels()]);
  expect(a).toEqual([]);
  expect(b).toEqual([]);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await api.labels();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});
