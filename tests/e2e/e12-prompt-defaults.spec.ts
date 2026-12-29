import fs from "node:fs";
import { test, expect } from "@playwright/test";
import {
  get_local_storage,
  launch_extension_context,
  mock_hosts,
  seed_storage,
  trigger_download_and_wait,
  wait_for_classify_page,
  wait_for_download_record,
  wait_for_saved_path,
} from "../helpers/extension";

test("E12 a rule saved with the prompt's defaults does not capture other sites", async () => {
  const { context, service_worker, user_data_dir, downloads_dir, extension_id } =
    await launch_extension_context({ native_downloads: true });
  try {
    await seed_storage(context, extension_id, { site_rules: [], rules: [], extension_rules: [] });

    await trigger_download_and_wait(mock_hosts.fantia, context);
    const prompt = await wait_for_classify_page(context);
    await expect(prompt.locator("#label-extension")).toHaveText("bin");
    await expect(prompt.locator("#match-any-note")).toBeVisible();
    await prompt.locator("#rule-folder").fill("Fantia");
    await Promise.all([prompt.waitForEvent("close"), prompt.locator("#save-rule").click()]);

    const { rules } = (await get_local_storage(service_worker, ["rules"])) as {
      rules: Array<{ matchers: unknown }>;
    };
    expect(rules.map((rule) => rule.matchers)).toEqual([{ site: ["fantia.test"] }]);

    // same extension, unrelated site
    await trigger_download_and_wait(mock_hosts.mega, context);
    expect(await wait_for_saved_path(service_worker, downloads_dir, "mega.test")).toBe(
      "Sites/mega.test/mega.test_shared-file.bin"
    );
    const record = await wait_for_download_record(
      service_worker,
      (item) => item.download_site === "mega.test"
    );
    expect(record.is_unclassified).toBe(true);
  } finally {
    await context.close();
    fs.rmSync(user_data_dir, { recursive: true, force: true });
  }
});
