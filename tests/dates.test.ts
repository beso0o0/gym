import { describe, expect, it } from "vitest";
import { CANCELLATION_CUTOFF_MS as SERVER_CUTOFF_MS } from "@/lib/data/bookings";
import {
  CANCELLATION_CUTOFF_MS as UI_CUTOFF_MS,
  cairoDateKey,
  cairoWallTime,
  getCairoWeekDays,
  isCancellationOpen,
  membershipProgress,
} from "@/lib/ui/dates";

// Egypt's DST (UTC+3) runs from the last Friday of April to the last Thursday of October.
// Winter offset is UTC+2. These tests pin the Africa/Cairo rules the UI and seed depend on.

describe("Cairo calendar", () => {
  it("rolls to the next Cairo day after 22:00 UTC (winter) and 21:00 UTC (summer)", () => {
    expect(cairoDateKey(new Date("2026-12-09T21:59:00Z"))).toBe("2026-12-09");
    expect(cairoDateKey(new Date("2026-12-09T22:00:00Z"))).toBe("2026-12-10");
    expect(cairoDateKey(new Date("2026-07-09T20:59:00Z"))).toBe("2026-07-09");
    expect(cairoDateKey(new Date("2026-07-09T21:00:00Z"))).toBe("2026-07-10");
  });

  it("starts the week on Saturday and ends on Friday", () => {
    // 2026-12-09 is a Wednesday; its week is Sat 5 Dec .. Fri 11 Dec.
    const days = getCairoWeekDays(new Date("2026-12-09T10:00:00Z")).map((d) => d.key);
    expect(days).toEqual([
      "2026-12-05",
      "2026-12-06",
      "2026-12-07",
      "2026-12-08",
      "2026-12-09",
      "2026-12-10",
      "2026-12-11",
    ]);
    // On a Saturday the week starts that day; on a Friday it ends that day.
    expect(getCairoWeekDays(new Date("2026-12-05T10:00:00Z"))[0].key).toBe("2026-12-05");
    expect(getCairoWeekDays(new Date("2026-12-11T10:00:00Z"))[6].key).toBe("2026-12-11");
  });

  it("uses the Cairo day, not the UTC day, to pick the week (Friday 23:30 Cairo is still Friday)", () => {
    // 2026-12-11T21:30Z = Friday 23:30 in Cairo (UTC+2): still the week of 5 Dec.
    expect(getCairoWeekDays(new Date("2026-12-11T21:30:00Z"))[0].key).toBe("2026-12-05");
    // 2026-12-11T22:30Z = Saturday 00:30 in Cairo: a new week starts on 12 Dec.
    expect(getCairoWeekDays(new Date("2026-12-11T22:30:00Z"))[0].key).toBe("2026-12-12");
  });
});

describe("cairoWallTime", () => {
  const winterNow = new Date("2026-12-09T10:00:00Z");

  it("maps a Cairo wall-clock time to the right UTC instant in winter and summer", () => {
    expect(cairoWallTime(1, 9, 0, winterNow).toISOString()).toBe("2026-12-10T07:00:00.000Z"); // UTC+2
    expect(cairoWallTime(0, 18, 30, new Date("2026-07-09T10:00:00Z")).toISOString()).toBe(
      "2026-07-09T15:30:00.000Z", // UTC+3
    );
  });

  it("stays correct across the DST changes", () => {
    // DST starts Fri 2026-04-24 at 00:00 (clocks 00:00 -> 01:00): 09:00 that day is UTC+3.
    const beforeStart = new Date("2026-04-22T10:00:00Z");
    expect(cairoWallTime(2, 9, 0, beforeStart).toISOString()).toBe("2026-04-24T06:00:00.000Z");
    expect(cairoWallTime(1, 9, 0, beforeStart).toISOString()).toBe("2026-04-23T07:00:00.000Z"); // still UTC+2
    // DST ends Thu 2026-10-29 at 24:00 (back to UTC+2 on Fri 30 Oct).
    const beforeEnd = new Date("2026-10-27T10:00:00Z");
    expect(cairoWallTime(2, 9, 0, beforeEnd).toISOString()).toBe("2026-10-29T06:00:00.000Z"); // Thu: UTC+3
    expect(cairoWallTime(3, 9, 0, beforeEnd).toISOString()).toBe("2026-10-30T07:00:00.000Z"); // Fri: UTC+2
  });

  it("round-trips through the Cairo date key", () => {
    for (let n = 0; n < 400; n += 7) {
      const at = cairoWallTime(n, 23, 30, winterNow);
      const expectedDay = cairoDateKey(new Date(winterNow.getTime() + n * 86_400_000));
      expect(cairoDateKey(at)).toBe(expectedDay);
    }
  });
});

describe("membershipProgress", () => {
  it("counts Cairo calendar days and clamps to the plan length", () => {
    const m = { startsAt: new Date("2026-12-01T09:00:00Z"), endsAt: new Date("2026-12-31T09:00:00Z") };
    expect(membershipProgress(m, new Date("2026-12-09T10:00:00Z"))).toEqual({
      totalDays: 30,
      daysLeft: 22,
      percent: 73,
    });
    expect(membershipProgress(m, new Date("2026-11-01T10:00:00Z")).daysLeft).toBe(30); // before start
    expect(membershipProgress(m, new Date("2027-02-01T10:00:00Z"))).toMatchObject({ daysLeft: 0, percent: 0 });
  });
});

describe("cancellation cutoff", () => {
  it("is the same value and the same strict comparison as the server's", () => {
    expect(UI_CUTOFF_MS).toBe(SERVER_CUTOFF_MS);
    const now = new Date("2026-12-09T10:00:00Z");
    const exactlyAtCutoff = new Date(now.getTime() + SERVER_CUTOFF_MS);
    // The server requires starts_at > now + cutoff, so exactly at the cutoff is closed.
    expect(isCancellationOpen(exactlyAtCutoff, now)).toBe(false);
    expect(isCancellationOpen(new Date(exactlyAtCutoff.getTime() + 1), now)).toBe(true);
  });
});
