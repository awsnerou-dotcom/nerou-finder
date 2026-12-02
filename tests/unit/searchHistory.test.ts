import { describe, it, expect } from "vitest";
import { fetchSearchHistory, historySpan, HISTORY_DAYS } from "../../src/lib/searchConsole.js";
import type { DailyRow } from "../../src/lib/searchConsole.js";

const session = { auth: { Authorization: "Bearer t" }, site: "sc-domain:neroufinder.com" };

describe("which days to read", () => {
  const now = Date.parse("2026-12-02T10:00:00Z");
  it("reads everything Google keeps when nothing is stored, up to three days ago", () => {
    const span = historySpan(null, now)!;
    expect(span.to).toBe("2026-11-29");
    expect(Date.parse(`${span.to}T00:00:00Z`) - Date.parse(`${span.from}T00:00:00Z`)).toBe((HISTORY_DAYS - 3) * 864e5);
  });
  it("re-reads the last week of what is stored (Google corrects recent days)", () => {
    expect(historySpan("2026-11-25", now)).toEqual({ from: "2026-11-18", to: "2026-11-29" });
  });
  it("has nothing to read when stored data is already up to date and the week is covered by the gap", () => {
    expect(historySpan("2026-11-29", now)).toEqual({ from: "2026-11-22", to: "2026-11-29" });
    expect(historySpan("2027-01-01", now)).toBeNull();
  });
});

describe("reading the history", () => {
  const row = (i: number, date = "2026-11-10") => ({ keys: [date, `phrase ${i}`, "https://www.neroufinder.com/p", "QAT", "MOBILE"], clicks: 1, impressions: 5, ctr: 0.2, position: 4.5 });

  it("asks for every dimension, cuts the span into chunks, and pages through each chunk", async () => {
    const asked: { startDate: string; endDate: string; startRow: number; dimensions: string[]; rowLimit: number }[] = [];
    const send = (async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init!.body));
      asked.push(body);
      // the first chunk has 5 rows with a page size of 2: pages of 2, 2, 1; later chunks are empty
      const all = body.startDate === "2026-11-01" ? [0, 1, 2, 3, 4].map(i => row(i)) : [];
      return new Response(JSON.stringify({ rows: all.slice(body.startRow, body.startRow + body.rowLimit) }));
    }) as unknown as typeof fetch;
    const got: DailyRow[] = [];
    const total = await fetchSearchHistory(session, "2026-11-01", "2026-12-10", rows => { got.push(...rows); }, { send, chunkDays: 31, pageSize: 2 });
    expect(total).toBe(5);
    expect(got).toHaveLength(5);
    expect(got[0]).toEqual({ date: "2026-11-10", query: "phrase 0", page: "https://www.neroufinder.com/p", country: "qat", device: "mobile", clicks: 1, impressions: 5, ctr: 0.2, position: 4.5 });
    expect(asked[0].dimensions).toEqual(["date", "query", "page", "country", "device"]);
    // 2026-11-01..11-30 is 30 days; the next chunk starts at 12-01 and ends at the requested end
    expect(asked.map(a => [a.startDate, a.endDate, a.startRow])).toEqual([
      ["2026-11-01", "2026-12-01", 0], ["2026-11-01", "2026-12-01", 2], ["2026-11-01", "2026-12-01", 4], ["2026-12-02", "2026-12-10", 0]
    ]);
  });

  it("goes through the wrapper for each request, so a failure can be retried", async () => {
    let calls = 0, wrapped = 0;
    const send = (async () => { calls++; if (calls === 1) return new Response(JSON.stringify({ error: { message: "busy" } }), { status: 429 }); return new Response(JSON.stringify({ rows: [row(1)] })); }) as unknown as typeof fetch;
    const wrap = async <T,>(fn: () => Promise<T>): Promise<T> => { wrapped++; try { return await fn(); } catch { return fn(); } };
    const n = await fetchSearchHistory(session, "2026-11-10", "2026-11-10", () => {}, { send, wrap });
    expect(n).toBe(1);
    expect(wrapped).toBe(1);
    expect(calls).toBe(2);
  });

  it("carries the HTTP status on a refusal, so the retry rule can tell a busy server from a refusal", async () => {
    const send = (async () => new Response(JSON.stringify({ error: { message: "quota" } }), { status: 429 })) as unknown as typeof fetch;
    await expect(fetchSearchHistory(session, "2026-11-10", "2026-11-10", () => {}, { send })).rejects.toMatchObject({ status: 429 });
  });

  it("skips malformed rows instead of storing garbage", async () => {
    const send = (async () => new Response(JSON.stringify({ rows: [{ keys: ["2026-11-10"], clicks: 1, impressions: 1, ctr: 1, position: 1 }, row(1)] }))) as unknown as typeof fetch;
    const got: DailyRow[] = [];
    await fetchSearchHistory(session, "2026-11-10", "2026-11-10", rows => { got.push(...rows); }, { send });
    expect(got).toHaveLength(1);
  });
});
