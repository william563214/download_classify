import fs from "node:fs";
import { test, expect } from "@playwright/test";
import {
  get_local_storage,
  launch_extension_context,
  mock_hosts,
  seed_storage,
} from "../helpers/extension";

test("E7 editing a wildcard site rule from the popup keeps its scope", async () => {
  const { context, service_worker, user_data_dir, extension_id } =
    await launch_extension_context();
  try {
    const wildcard = {
      id: "s1",
      name: "FANBOX",
      host: "*.fanbox.test",
      target_folder: "Sites/FANBOX",
      match_target: "either",
      priority: 5,
      enabled: true,
    };
    await seed_storage(context, extension_id, { site_rules: [wildcard], rules: [] });
    const stored_rules = async () =>
      (await get_local_storage(service_worker, ["site_rules"])).site_rules;

    const popup = await context.newPage();
    const site = await context.newPage();
    await site.goto(mock_hosts.fanbox.replace("fanbox.test", "creator1.fanbox.test"));
    // the popup reads the active tab, so load it behind the site tab
    await site.bringToFront();
    await popup.goto(`chrome-extension://${extension_id}/src/popup/popup.html`);

    await expect(popup.locator("#site-rule-id")).toHaveValue("s1");
    await expect(popup.locator("#site-rule-scope")).toContainText("*.fanbox.test");

    const save_with_folder = async (folder: string) => {
      await popup.locator("#site-rule-folder").fill(folder);
      await popup
        .locator("#site-classify-form")
        .evaluate((form) => (form as HTMLFormElement).requestSubmit());
    };

    await save_with_folder("../outside");
    await expect(popup.locator("#site-save-status")).toHaveClass(/error/);
    expect(await stored_rules()).toEqual([wildcard]);

    await save_with_folder("Sites/FANBOX2");
    await expect(popup.locator("#site-save-status")).toHaveClass(/ok/);
    expect(await stored_rules()).toEqual([{ ...wildcard, target_folder: "Sites/FANBOX2" }]);
  } finally {
    await context.close();
    fs.rmSync(user_data_dir, { recursive: true, force: true });
  }
});
