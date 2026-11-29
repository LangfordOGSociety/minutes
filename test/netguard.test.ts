import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkUrl, guardedFetch, pinnedLookup } from "../src/netguard.js";

delete process.env.MINUTES_ALLOW_PRIVATE_HOSTS;   // these tests are about the refusal (the rest of the suite runs with it on, against 127.0.0.1)
const dns = (m: Record<string, string[]>) => async (h: string) => { if (!m[h]) throw new Error("ENOTFOUND"); return m[h]; };

describe("outgoing requests stay on the public internet", () => {
  const lookup = dns({ "city.example": ["203.0.113.5"], "inner.example": ["10.42.1.7"], "mixed.example": ["203.0.113.5", "169.254.169.254"] });

  it("checks every address a name resolves to, literals, schemes and credentials", async () => {
    assert.equal(await checkUrl("https://city.example/a", lookup), true);
    assert.equal(await checkUrl("https://inner.example/", lookup), false);
    assert.equal(await checkUrl("https://mixed.example/", lookup), false, "one private answer is enough to refuse");
    assert.equal(await checkUrl("http://169.254.169.254/latest/meta-data", lookup), false);
    assert.equal(await checkUrl("http://[::1]:8080/", lookup), false);
    assert.equal(await checkUrl("https://unknown.example/", lookup), false);
    assert.equal(await checkUrl("file:///etc/passwd", lookup), false);
    assert.equal(await checkUrl("https://user:pw@city.example/", lookup), false);
  });

  it("checks each hop of a redirect, not only the first", async () => {
    const calls: string[] = [];
    const fetchImpl = (async (u: string) => {
      calls.push(u);
      if (u === "https://city.example/start") return new Response(null, { status: 302, headers: { location: "https://inner.example/secret" } });
      if (u === "https://city.example/ok") return new Response(null, { status: 301, headers: { location: "/final" } });
      return new Response("fine", { status: 200 });
    }) as unknown as typeof fetch;
    await assert.rejects(guardedFetch("https://city.example/start", {}, { fetchImpl, lookup }), /not a public/);
    assert.deepEqual(calls, ["https://city.example/start"], "the private hop is never requested");
    const r = await guardedFetch("https://city.example/ok", {}, { fetchImpl, lookup });
    assert.equal(await r.text(), "fine");
    assert.equal(calls.at(-1), "https://city.example/final", "a relative redirect is followed");
    await assert.rejects(guardedFetch("http://10.0.0.1/", {}, { fetchImpl, lookup }), /not a public/);
  });

  it("gives up on a redirect loop", async () => {
    const fetchImpl = (async () => new Response(null, { status: 302, headers: { location: "https://city.example/again" } })) as unknown as typeof fetch;
    await assert.rejects(guardedFetch("https://city.example/again", {}, { fetchImpl, lookup }), /too many redirects/);
  });

  it("pins the connection to the addresses already checked", () => {
    const lookup = pinnedLookup(["203.0.113.5", "2001:db8::5"]);
    let got: { address: string; family: number }[] = [];
    lookup("city.example", { all: true }, (_e, addrs) => { got = addrs as { address: string; family: number }[]; });
    assert.deepEqual(got, [{ address: "203.0.113.5", family: 4 }, { address: "2001:db8::5", family: 6 }]);
    let one = "";
    lookup("city.example", {}, (_e, address) => { one = address as string; });
    assert.equal(one, "203.0.113.5");
  });
});
