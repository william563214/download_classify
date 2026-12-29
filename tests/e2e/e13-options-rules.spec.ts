import fs from "node:fs";
import { test, expect, type BrowserContext, type Page, type Worker } from "@playwright/test";
import {
  get_local_storage,
  launch_extension_context,
  mock_hosts,
  seed_storage,
  trigger_download_and_wait,
  wait_for_download_record,
} from "../helpers/extension";

type site_rule = { id: string; host: string; target_folder: string };

let context: BrowserContext;
let service_worker: Worker;
let user_data_dir: string;
let options: Page;
let extension_id: string;

function make_site_rule(id: string, host: string, target_folder: string) {
  return { id, name: id, host, target_folder, match_target: "either", priority: 30, enabled: true };
}

async function stored_site_rules(): Promise<string[][]> {
  const { site_rules } = await get_local_storage(service_worker, ["site_rules"]);
  return (site_rules as site_rule[]).map((rule) => [rule.host, rule.target_folder]);
}

async function open_options(): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extension_id}/src/options/options.html`);
  await expect(page.locator("#save-settings")).toBeEnabled();
  return page;
}

/** Replace what is stored, as an earlier version left it, and reopen the options page. */
async function reopen_with(data: Record<string, unknown>): Promise<void> {
  await options.close();
  await seed_storage(context, extension_id, data);
  options = await open_options();
}

async function save(expected: RegExp): Promise<void> {
  await options.locator("#save-settings").click();
  await expect(options.locator("#save-status")).toHaveText(expected);
}

const saved = /^(已儲存|Saved)$/;

test.beforeEach(async () => {
  const launched = await launch_extension_context();
  ({ context, service_worker, user_data_dir, extension_id } = launched);
  await seed_storage(context, extension_id, {
    site_rules: [make_site_rule("a", "a.test", "A"), make_site_rule("b", "b.test", "B")],
    rules: [],
    extension_rules: [],
  });
  options = await open_options();
  await expect(options.locator(".site-rule-card")).toHaveCount(2);
});

test.afterEach(async () => {
  await context.close();
  fs.rmSync(user_data_dir, { recursive: true, force: true });
});

test("E13 rules saved elsewhere survive a save from an already open options page", async () => {
  // unsaved edits in the page: change a, delete b
  await options.locator(".site-folder").nth(0).fill("A2");
  await options.locator(".delete-site-rule").nth(1).click();

  // the popup adds a rule meanwhile
  await options.evaluate(() =>
    chrome.runtime.sendMessage({
      type: "SAVE_SITE_CLASSIFICATION",
      payload: { name: "new", host: "new.test", target_folder: "New", match_target: "source" },
    })
  );
  await expect(options.locator(".site-rule-card")).toHaveCount(2);
  await save(saved);
  expect(await stored_site_rules()).toEqual([
    ["a.test", "A2"],
    ["new.test", "New"],
  ]);

  // and later edits a rule this page already shows
  await options.evaluate(() =>
    chrome.runtime.sendMessage({
      type: "SAVE_SITE_CLASSIFICATION",
      payload: { name: "new", host: "new.test", target_folder: "New2", match_target: "source" },
    })
  );
  await expect(options.locator(".site-folder").nth(1)).toHaveValue("New2");
  await save(saved);
  expect(await stored_site_rules()).toEqual([
    ["a.test", "A2"],
    ["new.test", "New2"],
  ]);
});

test("E13 adding or deleting a card keeps unsaved edits in the other cards", async () => {
  await options.locator("#add-site-rule").click();
  await options.locator(".site-host").nth(2).fill("fantia.jp");
  await options.locator(".site-folder").nth(2).fill("Creators/Fantia");
  await options.locator("#add-site-rule").click();
  await expect(options.locator(".site-host").nth(2)).toHaveValue("fantia.jp");
  await options.locator(".delete-site-rule").nth(3).click();
  await expect(options.locator(".site-folder").nth(2)).toHaveValue("Creators/Fantia");

  await options.locator("#add-rule").click();
  await options.locator(".rule-name").fill("custom");
  await options.locator("#add-rule").click();
  await options.locator(".delete-rule").nth(1).click();
  await expect(options.locator(".rule-name")).toHaveValue("custom");

  await options.locator("#add-extension-rule").click();
  await options.locator(".ext-name").fill("ext");
  await options.locator("#add-extension-rule").click();
  await options.locator(".delete-ext-rule").nth(1).click();
  await expect(options.locator(".ext-name")).toHaveValue("ext");

  // importing a file that only has custom rules must not reset the site cards
  await options.locator(".site-folder").nth(0).fill("A2");
  await options.locator("#import-rules-file").setInputFiles({
    name: "rules.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ rules: [] })),
  });
  await expect(options.locator(".rule-name")).toHaveCount(0);
  await expect(options.locator(".site-folder").nth(0)).toHaveValue("A2");
});

test("E13 hosts and extensions are normalized and unusable folders are refused", async () => {
  await options.locator(".site-host").nth(0).fill("https://fantia.jp/");
  await options.locator(".site-host").nth(1).fill("*.例え.jp:8080");
  await options.locator("#known-hosts").fill("https://mega.nz/\n*.example.com");
  await options.locator("#inquiry-sites").fill("Mega.nz:443");
  await options.locator("#add-rule").click();
  await options.locator(".rule-extension").fill(".zip, .RAR");
  await options.locator(".rule-site").fill("https://cdn.test/*");
  await options.locator(".rule-source-site").fill("https://forum.test/thread\nblog.*");
  await options.locator("#add-extension-rule").click();
  await options.locator(".ext-extension").fill(" .PDF");

  await options.locator(".ext-folder").fill("C:\\Downloads");
  await save(/C:\\Downloads/);
  expect(await stored_site_rules()).toEqual([
    ["a.test", "A"],
    ["b.test", "B"],
  ]);

  await options.locator(".ext-folder").fill("PDF");
  await save(saved);
  await expect(options.locator(".site-host").nth(0)).toHaveValue("fantia.jp");
  await expect(options.locator("#known-hosts")).toHaveValue("mega.nz\nexample.com");
  expect(await stored_site_rules()).toEqual([
    ["fantia.jp", "A"],
    ["*.xn--r8jz45g.jp", "B"],
  ]);
  const stored = await get_local_storage(service_worker, ["rules", "extension_rules", "settings"]);
  expect(stored).toMatchObject({
    rules: [
      {
        matchers: {
          extension: ["zip", "rar"],
          site: ["https://cdn.test/*"],
          source_site: ["forum.test", "blog.*"],
        },
      },
    ],
    extension_rules: [{ extension: "pdf", target_folder: "PDF" }],
    settings: { attribution: { known_file_hosts: ["mega.nz", "example.com"], inquiry_sites: ["mega.nz"] } },
  });
});

test("E13 a failed write is reported instead of shown as saved", async () => {
  await options.evaluate(async () => {
    const used = await chrome.storage.local.getBytesInUse();
    await chrome.storage.local.set({
      filler: "x".repeat(chrome.storage.local.QUOTA_BYTES - used - 100),
    });
  });
  for (let index = 0; index < 3; index += 1) {
    await options.locator("#add-site-rule").click();
    await options.locator(".site-host").last().fill(`new${index}.test`);
  }
  await save(/^(儲存失敗|Save failed)$/);
  expect(await stored_site_rules()).toHaveLength(2);
  await expect(options.locator(".site-rule-card")).toHaveCount(5);
});

test("E13 a partly failed save still refreshes the running worker", async () => {
  await reopen_with({
    site_rules: [],
    rules: [
      {
        id: "r1",
        name: "Deleted",
        target_folder: "DeletedRule",
        priority: 1,
        enabled: true,
        matchers: { site: ["fantia.test"] },
      },
    ],
  });
  await options.evaluate(async () => {
    const used = await chrome.storage.local.getBytesInUse();
    await chrome.storage.local.set({
      filler: "x".repeat(chrome.storage.local.QUOTA_BYTES - used - 100),
    });
  });
  await options.locator(".delete-rule").click();
  await options.locator("#add-site-rule").click();
  await options.locator(".site-host").fill("new.test");
  await options.locator(".site-name").fill("x".repeat(2000));
  await save(/^(儲存失敗|Save failed)$/);
  expect(await get_local_storage(service_worker, ["rules"])).toEqual({ rules: [] });

  await trigger_download_and_wait(mock_hosts.fantia, context);
  const record = await wait_for_download_record(
    service_worker,
    (item) => item.download_site === "fantia.test"
  );
  expect(record.target_folder).toBe("Sites/fantia.test");
});

test("E13 saving does not rewrite stored entries nobody edited", async () => {
  // typed on an old version: never matched, so the user added working rules next to them
  const dead_site = make_site_rule("dead", "https://fantia.test/", "Old");
  const prompt_rule = {
    id: "working",
    name: "New",
    target_folder: "New",
    priority: 50,
    enabled: true,
    matchers: { site: ["fantia.test"] },
  };
  const dead_rule = {
    ...prompt_rule,
    id: "dead",
    target_folder: "Old",
    priority: 1,
    matchers: { source_site: ["https://fantia.test/"], extension: [".bin"] },
  };
  const dead_extension = { name: "bin", extension: ".bin", target_folder: "Old" };
  const { settings } = await get_local_storage(service_worker, ["settings"]);
  await reopen_with({
    site_rules: [dead_site],
    rules: [dead_rule, prompt_rule],
    extension_rules: [dead_extension],
    settings: {
      ...(settings as object),
      attribution: {
        pending_ttl_minutes: 10,
        known_file_hosts: ["*.old.test"],
        inquiry_enabled: false,
        inquiry_sites: ["https://old.test/"],
      },
    },
  });

  // edit something in every section, but not the entries themselves
  await options.locator("#pending-ttl").fill("20");
  await options.locator("#known-hosts").fill("*.old.test\n*.new.test");
  await options.locator(".site-name").fill("renamed");
  await options.locator(".rule-name").nth(0).fill("renamed");
  await options.locator(".rule-extension").nth(0).fill(".bin,.zip");
  await options.locator(".ext-name").fill("renamed");
  await save(saved);

  const stored = await get_local_storage(service_worker, [
    "site_rules",
    "rules",
    "extension_rules",
    "settings",
  ]);
  expect(stored).toMatchObject({
    site_rules: [{ ...dead_site, name: "renamed" }],
    rules: [
      { name: "renamed", matchers: { source_site: ["https://fantia.test/"], extension: [".bin", "zip"] } },
      prompt_rule,
    ],
    extension_rules: [{ ...dead_extension, name: "renamed" }],
    settings: {
      attribution: {
        pending_ttl_minutes: 20,
        known_file_hosts: ["*.old.test", "new.test"],
        inquiry_sites: ["https://old.test/"],
      },
    },
  });

  await trigger_download_and_wait(mock_hosts.fantia, context);
  const record = await wait_for_download_record(
    service_worker,
    (item) => item.download_site === "fantia.test"
  );
  expect(record.target_folder).toBe("New");
});

test("E13 a second options tab only writes the sections edited in it", async () => {
  const custom = (id: string) => ({
    id,
    name: id,
    target_folder: id,
    priority: 50,
    enabled: true,
    matchers: { site: [`${id}.test`] },
  });
  await reopen_with({
    rules: [custom("x"), custom("y")],
    site_rules: [make_site_rule("a", "A.test", "A")],
    extension_rules: [{ name: "pdf", extension: "pdf", target_folder: "PDF" }],
  });
  const other = await open_options();

  // unsaved here: delete x, edit y and a
  await options.locator(".delete-rule").nth(0).click();
  await options.locator(".rule-folder").fill("Y-edited");
  await options.locator(".site-folder").fill("A-edited");

  // the other tab saves an extension rule and a setting
  await other.locator("#add-extension-rule").click();
  await other.locator(".ext-extension").nth(1).fill("psd");
  await other.locator("#known-hosts").fill("x.test");
  await other.locator("#save-settings").click();
  await expect(other.locator("#save-status")).toHaveText(saved);

  await expect(options.locator(".ext-extension")).toHaveCount(2);
  await expect(options.locator("#known-hosts")).toHaveValue("x.test");
  await expect(options.locator(".rule-folder")).toHaveValue("Y-edited");
  await expect(options.locator(".site-folder")).toHaveValue("A-edited");
  await save(saved);

  expect(
    await get_local_storage(service_worker, ["rules", "site_rules", "extension_rules", "settings"])
  ).toMatchObject({
    rules: [{ id: "y", target_folder: "Y-edited" }],
    site_rules: [{ host: "A.test", target_folder: "A-edited" }],
    extension_rules: [{ extension: "pdf" }, { extension: "psd" }],
    settings: { attribution: { known_file_hosts: ["x.test"] } },
  });
});

test("E13 editing one rule in another tab keeps the unsaved edits of the others here", async () => {
  const custom = (id: string) => ({
    id,
    name: id,
    target_folder: id,
    priority: 50,
    enabled: true,
    matchers: { site: [`${id}.test`] },
  });
  await reopen_with({ rules: [custom("x"), custom("y"), custom("z")] });
  const other = await open_options();

  await options.locator(".delete-rule").nth(0).click();
  await options.locator(".rule-folder").nth(0).fill("Y-edited");

  // this rewrites x and y too, with empty condition lists added
  await other.locator(".rule-folder").nth(2).fill("Z-other");
  await other.locator("#save-settings").click();
  await expect(other.locator("#save-status")).toHaveText(saved);

  await expect(options.locator(".rule-folder").nth(1)).toHaveValue("Z-other");
  await expect(options.locator(".rule-folder")).toHaveCount(2);
  await expect(options.locator(".rule-folder").nth(0)).toHaveValue("Y-edited");
});

test("E13 entries that can never match are refused with a message", async () => {
  await options.locator(".site-host").nth(0).fill("fantia.jp, fanbox.cc");
  await save(/fantia\.jp, fanbox\.cc/);
  await options.locator(".site-host").nth(0).fill("fantia.jp");
  await options.locator("#add-extension-rule").click();
  await options.locator(".ext-extension").fill("zip, rar");
  await save(/zip, rar/);
  expect(await stored_site_rules()).toEqual([
    ["a.test", "A"],
    ["b.test", "B"],
  ]);
});

test("E13 a page that failed to load cannot erase the rules", async () => {
  await options.close();
  options = await context.newPage();
  await options.addInitScript(() => {
    chrome.storage.local.get = (() => Promise.reject(new Error("read failed"))) as never;
  });
  await options.goto(`chrome-extension://${extension_id}/src/options/options.html`);
  await expect(options.locator("#save-status")).toHaveText(/載入失敗|could not be loaded/);
  for (const id of ["save-settings", "add-site-rule", "add-rule", "add-extension-rule"]) {
    await expect(options.locator(`#${id}`)).toBeDisabled();
  }
  await expect(options.locator("#import-rules-file")).toBeDisabled();
});

test("E13 a backup with blank or odd entries imports unchanged", async () => {
  const backup = {
    rules: [],
    site_rules: [
      make_site_rule("good", "good.test", "Good"),
      make_site_rule("blank", "", "Sites"),
      make_site_rule("odd", "one.test, two.test", "C:\\Old"),
    ],
    extension_rules: [
      { name: "none", extension: "", target_folder: "NoExtension" },
      { name: "zip", extension: ".zip", target_folder: "Zip" },
    ],
  };
  await options.locator("#import-rules-file").setInputFiles({
    name: "rules.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(backup)),
  });
  await expect(options.locator(".site-rule-card")).toHaveCount(3);

  // text typed after the import is still checked
  await options.locator(".site-host").nth(0).fill("a.test, b.test");
  await save(/a\.test, b\.test/);
  await options.locator(".site-host").nth(0).fill("good.test");
  await save(saved);
  expect(await get_local_storage(service_worker, Object.keys(backup))).toEqual(backup);
});
