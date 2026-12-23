import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchTickerMap, fetchSubmissions, fetchConcept, padCik } from "../src/sources/sec-source.js";

function fakeStorage() {
  const map = new Map();
  return {
    map,
    async get(keys) {
      if (Array.isArray(keys)) return Object.fromEntries(keys.filter((k) => map.has(k)).map((k) => [k, map.get(k)]));
      if (keys === null || keys === undefined) return Object.fromEntries(map);
      return map.has(keys) ? { [keys]: map.get(keys) } : {};
    },
    async set(obj) { for (const [k, v] of Object.entries(obj)) map.set(k, v); },
    async remove(keys) { for (const k of Array.isArray(keys) ? keys : [keys]) map.delete(k); },
    async clear() { map.clear(); },
  };
}
const jsonResponse = (json, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => json, text: async () => JSON.stringify(json) });

test("ticker map zero-pads CIK to 10 digits", async () => {
  const fetchFn = async () => jsonResponse({ "0": { cik_str: 320193, ticker: "AAPL", title: "Apple Inc." } });
  const r = await fetchTickerMap({ fetchFn, storage: fakeStorage() });
  assert.equal(r.ok, true);
  assert.equal(r.map.AAPL.cik, "0000320193");
  assert.equal(r.map.AAPL.name, "Apple Inc.");
});
test("ticker map is cached: second call does not refetch", async () => {
  let calls = 0;
  const fetchFn = async () => { calls += 1; return jsonResponse({ "0": { cik_str: 320193, ticker: "AAPL", title: "Apple Inc." } }); };
  const storage = fakeStorage();
  await fetchTickerMap({ fetchFn, storage });
  await fetchTickerMap({ fetchFn, storage });
  assert.equal(calls, 1);
});
test("404 concept returns empty entries, not an error", async () => {
  const fetchFn = async () => jsonResponse({}, 404);
  const r = await fetchConcept("320193", "Revenues", { fetchFn, storage: fakeStorage() });
  assert.equal(r.ok, true);
  assert.deepEqual(r.entries, []);
});
test("concept extracts USD entries", async () => {
  const fetchFn = async () => jsonResponse({ cik: 320193, tag: "NetIncomeLoss", units: { USD: [{ start: "2023-10-01", end: "2024-09-28", val: 93.7e9, fy: 2024, fp: "FY", form: "10-K", filed: "2024-11-01", accn: "x" }] } });
  const r = await fetchConcept("0000320193", "NetIncomeLoss", { fetchFn, storage: fakeStorage() });
  assert.equal(r.entries.length, 1);
  assert.equal(r.entries[0].fy, 2024);
  assert.equal(r.entries[0].val, 93.7e9);
});
test("network error returns ok false with reason", async () => {
  const fetchFn = async () => { throw new Error("boom"); };
  const r = await fetchConcept("320193", "NetIncomeLoss", { fetchFn, storage: fakeStorage() });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "network_error");
  assert.match(r.detail, /boom/);
});
test("HTTP 500 is an http_error", async () => {
  const r = await fetchTickerMap({ fetchFn: async () => jsonResponse({}, 500), storage: fakeStorage() });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "http_error");
});
test("submissions zips recent arrays index-wise", async () => {
  const fetchFn = async () => jsonResponse({
    name: "Apple Inc.", sic: "3571", sicDescription: "Computer and Office Equipment", fiscalYearEnd: "0930",
    filings: { recent: { accessionNumbers: ["a1", "a2"], filingDates: ["2024-11-01", "2024-08-01"], forms: ["10-K", "10-Q"], primaryDocuments: ["d1.htm", "d2.htm"], items: [[], ["303.03"]] } },
  });
  const r = await fetchSubmissions("320193", { fetchFn, storage: fakeStorage() });
  assert.equal(r.data.name, "Apple Inc.");
  assert.equal(r.data.filings.length, 2);
  assert.equal(r.data.filings[0].form, "10-K");
  assert.deepEqual(r.data.filings[1].items, ["303.03"]);
});
test("padCik pads and strips non-digits", () => {
  assert.equal(padCik(320193), "0000320193");
  assert.equal(padCik("0000320193"), "0000320193");
});
