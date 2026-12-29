import { describe, expect, it } from "vitest";
import { build_rule_from_form, suggest_rule_defaults } from "../../src/shared/rule-builder";
import type { DownloadRecord } from "../../src/shared/types";

function record(overrides: Partial<DownloadRecord>): DownloadRecord {
  return {
    original_filename: "pack.zip",
    download_site: "box.test",
    attributed_site: "box.test",
    target_folder: "Archives",
    category: "Archives",
    ...overrides,
  } as DownloadRecord;
}

function default_matchers(input: DownloadRecord) {
  return build_rule_from_form({ ...suggest_rule_defaults(input), record: input }).matchers;
}

describe("suggest_rule_defaults", () => {
  it("does not add the extension to a site rule (conditions are OR)", () => {
    expect(default_matchers(record({}))).toEqual({ site: ["box.test"] });
    expect(default_matchers(record({ attributed_site: "forum.test" }))).toEqual({
      source_site: ["forum.test"],
    });
  });

  it("falls back to the extension when no site is known", () => {
    expect(default_matchers(record({ download_site: "", attributed_site: "" }))).toEqual({
      extension: ["zip"],
    });
  });
});
