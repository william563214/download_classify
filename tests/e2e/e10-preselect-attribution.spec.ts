import fs from "node:fs";
import { test, expect } from "@playwright/test";
import {
  delay,
  get_download_records,
  launch_extension_context,
  mock_hosts,
  seed_storage,
  wait_for_classify_page,
} from "../helpers/extension";

test("E10 a confirmed source is preselected next time but not written until confirmed", async () => {
  const { context, service_worker, user_data_dir, extension_id } =
    await launch_extension_context();
  try {
    await seed_storage(context, extension_id, {
      site_rules: [],
      rules: [],
      extension_rules: [],
      settings: {
        rename: { add_source_domain: false, domain_position: "prefix", separator: "_" },
        attribution: {
          pending_ttl_minutes: 10,
          known_file_hosts: ["mega.test"],
          inquiry_sites: ["mega.test"],
          inquiry_enabled: true,
        },
        unclassified_prompt: { enabled: false },
        history_imported: true,
      },
    });

    const page = await context.newPage();
    const download_via_forum = async () => {
      await page.goto(mock_hosts.forum, { waitUntil: "domcontentloaded" });
      await page.locator("#outbound-link").click();
      await page.waitForURL(/mega\.test/);
      await delay(500);
      await Promise.all([
        page.waitForEvent("download", { timeout: 30_000 }),
        page.locator("#download-link").click(),
      ]);
      return wait_for_classify_page(context);
    };
    const attributed_sites = async () =>
      (await get_download_records(service_worker)).map((item) => item.attributed_site);
    const checked = 'input[name="attribution-choice"]:checked';
    const forum = 'input[name="attribution-choice"][value^="forum.test::"]';

    const first = await download_via_forum();
    // nothing confirmed yet, so the forum is offered but not preselected
    await expect(first.locator(forum)).toHaveCount(1);
    await expect(first.locator(checked)).not.toHaveValue(/^forum\.test::/);
    await first.locator(forum).check();
    await first.locator("#confirm-attribution").click();
    await expect.poll(attributed_sites).toEqual(["forum.test"]);
    // the window stays open to offer a rule for the still-unclassified file
    await first.close();

    const second = await download_via_forum();
    await expect(second.locator(checked)).toHaveValue(/^forum\.test::/);
    await expect(second.locator(".attribution-option").first()).toContainText(
      /先前確認過|Confirmed before/
    );
    const before_confirm = await attributed_sites();
    expect(before_confirm).toHaveLength(2);
    expect(before_confirm.filter((site) => site === "forum.test")).toHaveLength(1);

    await second.locator("#confirm-attribution").click();
    await expect.poll(attributed_sites).toEqual(["forum.test", "forum.test"]);
  } finally {
    await context.close();
    fs.rmSync(user_data_dir, { recursive: true, force: true });
  }
});
