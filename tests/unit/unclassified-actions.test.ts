import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ClassificationRule, DownloadRecord } from "../../src/shared/types";

let record: DownloadRecord;
let rules: ClassificationRule[];
let save_error: Error | null = null;
let record_error: Error | null = null;
const reload_rules = vi.fn(async () => {});

const patch = async (_id: number, fields: Partial<DownloadRecord>) => {
  if (record_error) {
    throw record_error;
  }
  record = { ...record, ...fields };
};

vi.mock("../../src/background/download-handler", () => ({
  init_download_cache: () => reload_rules(),
}));
vi.mock("../../src/background/unclassified-prompt", () => ({
  close_classify_window: async () => {},
  dismiss_unclassified_prompt: async () => {},
}));
vi.mock("../../src/shared/storage", () => ({
  get_attribution_candidates: async () => [
    candidate("mega.test", "referrer"),
    candidate("forum.test", "link_click"),
  ],
  get_download_record: async () => record,
  get_rules: async () => rules,
  save_rules: async (next: ClassificationRule[]) => {
    if (save_error) {
      throw save_error;
    }
    rules = next;
  },
  mark_attribution_inquiry_dismissed: (id: number) =>
    patch(id, { attribution_inquiry_dismissed: true }),
  mark_download_classified: (id: number, category: string, target_folder: string) =>
    patch(id, { category, target_folder, is_unclassified: false }),
  update_download_attribution: (
    id: number,
    attributed_site: string,
    attributed_page_url: string,
    attributed_page_title: string,
    attribution_method: DownloadRecord["attribution_method"]
  ) =>
    patch(id, { attributed_site, attributed_page_url, attributed_page_title, attribution_method }),
}));

const candidate = (site: string, method: string) => ({
  id: `${site}::http://${site}/`,
  site,
  page_url: `http://${site}/`,
  page_title: "",
  method,
  confidence: "high",
  label: site,
});

const payload = {
  download_id: 1,
  name: "Forum",
  target_folder: "Forum",
  priority: 50,
  use_source_site: true,
  use_download_site: false,
  use_extension: false,
  use_filename: false,
};

const { confirm_attribution_only, save_rule_from_unclassified } = await import(
  "../../src/background/unclassified-actions"
);

describe("confirming a source and saving a rule", () => {
  beforeEach(() => {
    rules = [];
    save_error = null;
    record_error = null;
    reload_rules.mockClear();
    record = {
      download_id: 1,
      download_site: "mega.test",
      attributed_site: "mega.test",
      attribution_method: "referrer",
      original_filename: "a.zip",
      is_unclassified: true,
    } as DownloadRecord;
  });

  it("keeps the confirmed source when the rule is saved afterwards", async () => {
    expect(await confirm_attribution_only(1, "forum.test::http://forum.test/")).toMatchObject({
      ok: true,
      keep_open: true,
    });
    // the page removes the radio buttons after confirming, so no id is sent
    expect(await save_rule_from_unclassified(payload)).toEqual({ ok: true });
    expect(record).toMatchObject({ attributed_site: "forum.test", attribution_method: "link_click" });
    expect(rules[0].matchers).toEqual({ source_site: ["forum.test"] });
  });

  it("reports an unknown choice instead of storing another source", async () => {
    expect((await confirm_attribution_only(1, "gone")).ok).toBe(false);
    expect((await confirm_attribution_only(1)).ok).toBe(false);
    expect(
      (await save_rule_from_unclassified({ ...payload, selected_attribution_id: "gone" })).ok
    ).toBe(false);
    expect(record.attributed_site).toBe("mega.test");
    expect(rules).toEqual([]);
  });

  it("leaves the record alone when the rule has no match condition", async () => {
    const before = record;
    const result = await save_rule_from_unclassified({
      ...payload,
      use_source_site: false,
      selected_attribution_id: "forum.test::http://forum.test/",
    });
    expect(result.ok).toBe(false);
    expect(record).toEqual(before);
  });

  it("leaves the record alone when the rule cannot be stored", async () => {
    const before = record;
    save_error = new Error("disk full");
    await expect(
      save_rule_from_unclassified({
        ...payload,
        selected_attribution_id: "forum.test::http://forum.test/",
      })
    ).rejects.toThrow("disk full");
    expect(record).toEqual(before);
  });

  it.each([["with"], ["without"]])(
    "counts a stored rule as saved when the record cannot be written: %s a source",
    async (name) => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      record_error = new Error("disk full");
      const selected_attribution_id =
        name === "with" ? "forum.test::http://forum.test/" : undefined;
      expect(await save_rule_from_unclassified({ ...payload, selected_attribution_id })).toEqual({
        ok: true,
      });
      expect(rules).toHaveLength(1);
      // the rule applies to the next download
      expect(reload_rules).toHaveBeenCalledOnce();
    }
  );

  it("rejects drive and parent folders before changing anything", async () => {
    for (const target_folder of ["D:\\Media", "/C:/x", "../Up"]) {
      const result = await save_rule_from_unclassified({
        ...payload,
        target_folder,
        selected_attribution_id: "forum.test::http://forum.test/",
      });
      expect(result.ok).toBe(false);
      expect(result.error).toBeTruthy();
    }
    expect(record.attributed_site).toBe("mega.test");
    expect(rules).toEqual([]);
  });

  it("records the folder name the browser will use", async () => {
    await save_rule_from_unclassified({ ...payload, target_folder: "Work: Docs" });
    expect(record.target_folder).toBe("Work_ Docs");
  });
});
