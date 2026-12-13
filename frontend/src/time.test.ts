import { describe, expect, it } from "vitest";
import { localToday, addCalendarDays, learningDate } from "./time";
describe("learner timezone boundaries", () => {
  it("uses the profile calendar day instead of the device day at opposite boundaries", () => {
    const instant = new Date("2026-11-04T10:30:00Z");
    expect(localToday("Pacific/Kiritimati", instant)).toBe("2026-11-05");
    expect(localToday("Pacific/Pago_Pago", instant)).toBe("2026-11-03");
    expect(learningDate(instant.toISOString(), "Pacific/Kiritimati")).toBe(
      "Nov 5, 2026",
    );
    expect(learningDate(instant.toISOString(), "Pacific/Pago_Pago")).toBe(
      "Nov 3, 2026",
    );
  });
  it("adds calendar days without converting a task date into an instant in the device zone", () => {
    expect(addCalendarDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addCalendarDays("2028-02-28", 1)).toBe("2028-02-29");
  });
});
