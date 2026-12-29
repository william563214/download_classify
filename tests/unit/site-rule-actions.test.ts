import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SiteClassificationRule } from "../../src/shared/types";

let stored: SiteClassificationRule[] = [];

vi.mock("../../src/shared/storage", () => ({
  get_site_rules: async () => structuredClone(stored),
  save_site_rules: async (rules: SiteClassificationRule[]) => {
    stored = rules;
  },
}));
vi.mock("../../src/background/download-handler", () => ({
  init_download_cache: async () => undefined,
}));

const { upsert_site_classification } = await import("../../src/background/site-rule-actions");

const wildcard: SiteClassificationRule = {
  id: "s1",
  name: "FANBOX",
  host: "*.fanbox.test",
  target_folder: "Sites/FANBOX",
  match_target: "either",
  priority: 5,
  enabled: true,
};

describe("upsert_site_classification", () => {
  beforeEach(() => {
    stored = [{ ...wildcard }];
  });

  it("keeps the host of the broader rule the popup is editing", async () => {
    await upsert_site_classification({
      id: "s1",
      name: "FANBOX",
      host: "creator1.fanbox.test",
      target_folder: "Sites/FANBOX2",
      match_target: "either",
    });
    expect(stored).toEqual([{ ...wildcard, target_folder: "Sites/FANBOX2" }]);
  });

  it("adds a rule instead of replacing a disabled broader one", async () => {
    stored = [{ ...wildcard, host: "corp.test", enabled: false }];
    await upsert_site_classification({
      name: "Wiki",
      host: "wiki.corp.test",
      target_folder: "Wiki",
      match_target: "source",
    });
    expect(stored).toHaveLength(2);
    expect(stored[0]).toMatchObject({ host: "corp.test", enabled: false });
    expect(stored[1]).toMatchObject({ host: "wiki.corp.test", target_folder: "Wiki" });
  });

  it("reuses a rule for exactly the same host", async () => {
    stored = [{ ...wildcard, host: " Wiki.Corp.test ", enabled: false }];
    await upsert_site_classification({
      name: "Wiki",
      host: "wiki.corp.test",
      target_folder: "Wiki",
      match_target: "source",
    });
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ id: "s1", target_folder: "Wiki", enabled: true });
  });
});
