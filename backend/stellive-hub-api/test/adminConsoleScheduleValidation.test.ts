import { describe, expect, it } from "vitest";
import { renderAdminConsoleHtml } from "../src/admin/adminConsoleHtml.js";

function extractScheduleFieldRegex(html: string): RegExp {
  const match = html.match(/String\(error\.field \|\| ""\)\.match\(\/(.+?)\/\);/);
  expect(match).not.toBeNull();
  return new RegExp(match![1]);
}

describe("admin console schedule validation highlighting", () => {
  it.each(["en", "ko"] as const)("emits a schedule field regex that matches server validation fields (%s)", (locale) => {
    const regex = extractScheduleFieldRegex(renderAdminConsoleHtml(locale));

    expect(regex.source).toBe("^scheduleItems\\.(\\d+)(?:\\.(.+))?$");
    expect("scheduleItems.0.title".match(regex)?.slice(1)).toEqual(["0", "title"]);
    expect("scheduleItems.12".match(regex)?.slice(1)).toEqual(["12", undefined]);
    expect(regex.test("scheduleItemsX0.title")).toBe(false);
    expect(regex.test("title")).toBe(false);
  });
});
