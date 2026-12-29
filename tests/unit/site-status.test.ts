import { describe, expect, it } from "vitest";
import { build_context_from_urls } from "../../src/background/classifier";
import { default_settings } from "../../src/shared/constants";
import { classify_by_site } from "../../src/shared/site-classifier";
import { resolve_site_status } from "../../src/shared/site-status";
import type { SiteClassificationRule } from "../../src/shared/types";

const rule = (id: string, host: string, priority: number): SiteClassificationRule => ({
  id,
  name: id,
  host,
  target_folder: id,
  match_target: "either",
  priority,
  enabled: true,
});

describe("resolve_site_status", () => {
  it("offers the rule that classification really uses", () => {
    const rules = [rule("wide", "*.fanbox.test", 30), rule("specific", "a.fanbox.test", 1)];
    const status = resolve_site_status("a.fanbox.test", [], rules, default_settings);
    const url = "http://a.fanbox.test/";
    const used = classify_by_site(
      build_context_from_urls(1, url, "a.fanbox.test", url, "", "referrer", "medium"),
      rules
    );

    expect(status.site_rule?.id).toBe("specific");
    expect(used?.matched_rule_id).toBe("site:specific");
    expect(status.classification_matches.map((match) => match.name)).toEqual(["specific", "wide"]);
    expect(rules[0].id).toBe("wide");
  });
});
