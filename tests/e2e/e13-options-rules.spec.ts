import fs from "node:fs";
import { test, expect, type BrowserContext, type Page, type Worker } from "@playwright/test";
import { get_local_storage, launch_extension_context, seed_storage } from "../helpers/extension";

type site_rule = { id: string; host: string; target_folder: string };

let context: BrowserContext;
let service_worker: Worker;
let user_data_dir: string;
let options: Page;

function make_site_rule(id: string, host: string, target_folder: string) {
  return { id, name: id, host, target_folder, match_target: "either", priority: 30, enabled: true };
}

async function stored_site_rules(): Promise<string[][]> {
  const { site_rules } = await get_local_storage(service_worker, ["site_rules"]);
  return (site_rules as site_rule[]).map((rule) => [rule.host, rule.target_folder]);
}

async function save(expected: RegExp): Promise<void> {
  await options.locator("#save-settings").click();
  await expect(options.locator("#save-status")).toHaveText(expected);
}

const saved = /^(已儲存|Saved)$/;

test.beforeEach(async () => {
  const launched = await launch_extension_context();
  ({ context, service_worker, user_data_dir } = launched);
  await seed_storage(context, launched.extension_id, {
    site_rules: [make_site_rule("a", "a.test", "A"), make_site_rule("b", "b.test", "B")],
    rules: [],
    extension_rules: [],
  });
  options = await context.newPage();
  await options.goto(`chrome-extension://${launched.extension_id}/src/options/options.html`);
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
  await options.locator("#known-hosts").fill("https://mega.nz/");
  await options.locator("#inquiry-sites").fill("Mega.nz:443");
  await options.locator("#add-rule").click();
  await options.locator(".rule-extension").fill(".zip, .RAR");
  await options.locator(".rule-site").fill("https://cdn.test/*");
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
  await expect(options.locator("#known-hosts")).toHaveValue("mega.nz");
  expect(await stored_site_rules()).toEqual([
    ["fantia.jp", "A"],
    ["*.xn--r8jz45g.jp", "B"],
  ]);
  const stored = await get_local_storage(service_worker, ["rules", "extension_rules", "settings"]);
  expect(stored).toMatchObject({
    rules: [{ matchers: { extension: ["zip", "rar"], site: ["https://cdn.test/*"] } }],
    extension_rules: [{ extension: "pdf", target_folder: "PDF" }],
    settings: { attribution: { known_file_hosts: ["mega.nz"], inquiry_sites: ["mega.nz"] } },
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
  }
  await save(/^(儲存失敗|Save failed)$/);
  expect(await stored_site_rules()).toHaveLength(2);
  await expect(options.locator(".site-rule-card")).toHaveCount(5);
});
