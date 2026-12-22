import fs from "node:fs";
import { test, expect } from "@playwright/test";
import {
  delay,
  find_classify_pages,
  get_download_records,
  launch_extension_context,
  mock_hosts,
  seed_storage,
  stop_service_worker,
} from "../helpers/extension";

test("E9 first download after the service worker was stopped is classified", async () => {
  const { context, user_data_dir, extension_id } = await launch_extension_context();
  try {
    await seed_storage(context, extension_id, {
      site_rules: [
        {
          id: "site-fantia",
          name: "Fantia",
          host: "fantia.test",
          target_folder: "Sites/Fantia",
          match_target: "download",
          priority: 1,
          enabled: true,
        },
      ],
      rules: [],
      extension_rules: [],
      settings: { unclassified_prompt: { enabled: true }, history_imported: true },
    });

    // Load the page first: the same-site link sends no message, so the
    // download event itself is what wakes the worker.
    const page = await context.newPage();
    await page.goto(mock_hosts.fantia, { waitUntil: "load" });
    await delay(500);
    await stop_service_worker(context, extension_id);

    await page.locator("#download-link").click();

    // read IndexedDB from an extension page; the old worker handle is stale
    const viewer = await context.newPage();
    await viewer.goto(`chrome-extension://${extension_id}/icons/icon16.png`);
    await expect
      .poll(async () => (await get_download_records(viewer)).map((item) => item.state))
      .toEqual(["complete"]);
    // let any late onCreated / onChanged writes settle before asserting
    await delay(1500);

    const [record] = await get_download_records(viewer);
    expect(record).toMatchObject({
      matched_rule_id: "site:site-fantia",
      target_folder: "Sites/Fantia",
      is_unclassified: false,
      state: "complete",
    });
    expect(find_classify_pages(context).length).toBe(0);
  } finally {
    await context.close();
    fs.rmSync(user_data_dir, { recursive: true, force: true });
  }
});
