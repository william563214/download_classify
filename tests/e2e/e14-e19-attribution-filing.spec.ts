import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, expect, type BrowserContext, type Page, type Worker } from "@playwright/test";
import {
  delay,
  find_classify_pages,
  get_download_records,
  get_local_storage,
  launch_extension_context,
  mock_hosts,
  seed_storage,
  wait_for_classify_page,
} from "../helpers/extension";

const settings = (prompt: boolean, separator = "_") => ({
  rename: { add_source_domain: true, domain_position: "prefix", separator },
  attribution: {
    pending_ttl_minutes: 10,
    known_file_hosts: ["mega.test"],
    inquiry_sites: ["mega.test"],
    inquiry_enabled: true,
  },
  unclassified_prompt: { enabled: prompt },
  history_imported: true,
});
const empty_rules = { site_rules: [], rules: [], extension_rules: [] };
const site_rule = (host: string, target_folder: string, match_target = "source") => ({
  id: host,
  name: host,
  host,
  target_folder,
  match_target,
  priority: 1,
  enabled: true,
});
const forum_radio = 'input[name="attribution-choice"][value^="forum.test::"]';

async function open_mega_from_forum(context: BrowserContext, query = ""): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`${mock_hosts.forum}${query}`, { waitUntil: "domcontentloaded" });
  await page.locator("#outbound-link").click();
  await page.waitForURL(/mega\.test/);
  await delay(500);
  return page;
}

async function wait_for_complete(service_worker: Worker, count = 1) {
  await expect
    .poll(
      async () =>
        (await get_download_records(service_worker)).filter((item) => item.state === "complete")
          .length
    )
    .toBe(count);
  return get_download_records(service_worker);
}

async function open_rule_from_popup(context: BrowserContext, extension_id: string) {
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extension_id}/src/popup/popup.html`);
  await popup.locator("#unclassified-list button").first().click();
  const classify = await wait_for_classify_page(context);
  await expect(classify.locator("#rule-form")).toBeVisible();
  return classify;
}

test("E14 a confirmed source survives reopening the window and saving a rule", async () => {
  const { context, service_worker, user_data_dir, extension_id } =
    await launch_extension_context();
  try {
    await seed_storage(context, extension_id, { ...empty_rules, settings: settings(true) });
    // the double-escaped query is what an unescaped radio value would corrupt
    const page = await open_mega_from_forum(context, "?f=1&amp;t=2");
    await page.locator("#download-link").click();

    const first = await wait_for_classify_page(context);
    await first.locator(forum_radio).check();
    await first.locator("#confirm-attribution").click();
    await expect(first.locator(forum_radio)).toHaveCount(0);
    await expect(first.locator("#label-source-site")).toHaveText("forum.test");
    expect((await get_download_records(service_worker))[0]).toMatchObject({
      attributed_site: "forum.test",
      attributed_page_url: `${mock_hosts.forum}?f=1&amp;t=2`,
    });
    await first.close();

    const second = await open_rule_from_popup(context, extension_id);
    await expect(second.locator('input[name="attribution-choice"]')).toHaveCount(0);
    await second.locator("#rule-folder").fill("../Forum");
    await second.locator("#save-rule").click();
    await expect(second.locator("#error-message")).toBeVisible();
    await second.locator("#rule-folder").fill("Forum");
    await second.locator("#save-rule").click();

    await expect
      .poll(async () => (await get_local_storage(service_worker, ["rules"])).rules)
      .toMatchObject([{ target_folder: "Forum", matchers: { source_site: ["forum.test"] } }]);
    expect((await get_download_records(service_worker))[0].attributed_site).toBe("forum.test");
  } finally {
    await context.close();
    fs.rmSync(user_data_dir, { recursive: true, force: true });
  }
});

for (const [name, link, download_site] of [
  ["a redirect to another host", "#redirect-link", "cdn.test"],
  ["a blob URL", "#blob-link", "mega.test"],
]) {
  test(`E15 the source is asked for when the file host serves ${name}`, async () => {
    const { context, service_worker, user_data_dir, extension_id } =
      await launch_extension_context();
    try {
      await seed_storage(context, extension_id, { ...empty_rules, settings: settings(false) });
      for (const preselected of [false, true]) {
        const page = await open_mega_from_forum(context);
        await page.locator(link).click();
        const classify = await wait_for_classify_page(context);
        await expect(classify.locator(forum_radio)).toHaveCount(1);
        await expect(classify.locator(forum_radio)).toBeChecked({ checked: preselected });
        await classify.locator(forum_radio).check();
        await classify.locator("#confirm-attribution").click();
        await expect
          .poll(async () =>
            (await get_download_records(service_worker)).every(
              (item) => item.attributed_site === "forum.test"
            )
          )
          .toBe(true);
        await classify.close();
      }
      expect((await get_download_records(service_worker))[0]).toMatchObject({
        download_site,
        host_site: "mega.test",
      });
    } finally {
      await context.close();
      fs.rmSync(user_data_dir, { recursive: true, force: true });
    }
  });
}

test("E15 no window opens by itself when the file host is the only possible source", async () => {
  const { context, service_worker, user_data_dir, extension_id } =
    await launch_extension_context();
  try {
    await seed_storage(context, extension_id, { ...empty_rules, settings: settings(false) });
    const page = await context.newPage();
    await page.goto(mock_hosts.mega);
    await page.locator("#redirect-link").click();
    const [record] = await wait_for_complete(service_worker);
    expect(record.host_site).toBe("mega.test");
    await delay(1500);
    expect(find_classify_pages(context)).toHaveLength(0);
    const classify = await open_rule_from_popup(context, extension_id);
    await expect(classify.locator('input[name="attribution-choice"]')).not.toHaveCount(0);
  } finally {
    await context.close();
    fs.rmSync(user_data_dir, { recursive: true, force: true });
  }
});

test("E16 files land in the recorded folder even when its name needed cleaning", async () => {
  const { context, service_worker, user_data_dir, downloads_dir, extension_id } =
    await launch_extension_context({ native_downloads: true });
  try {
    const page = await context.newPage();
    let count = 0;
    const download = async (folder: string, separator = "_") => {
      await seed_storage(context, extension_id, {
        ...empty_rules,
        site_rules: [site_rule("mega.test", folder)],
        settings: settings(false, separator),
      });
      await page.goto(mock_hosts.mega);
      await page.locator("#download-link").click();
      count += 1;
      const records = await wait_for_complete(service_worker, count);
      const record = records.reduce((a, b) => (Number(a.download_id) > Number(b.download_id) ? a : b));
      const [item] = await service_worker.evaluate(
        (id) => chrome.downloads.search({ id }),
        Number(record.download_id)
      );
      expect(fs.existsSync(item.filename)).toBe(true);
      const saved = path.relative(fs.realpathSync(downloads_dir), fs.realpathSync(item.filename));
      const saved_path = saved.split(path.sep).join("/");
      expect(saved_path.startsWith(`${record.target_folder}/`)).toBe(true);
      return saved_path;
    };

    expect(await download("Work/Docs")).toBe("Work/Docs/mega.test_shared-file.bin");
    for (const [index, folder] of [
      "D:\\Media",
      "Work: Docs",
      "Docs ",
      "../Up",
      ".hidden",
      "v1.",
      "~tmp",
      "CON",
      "aux.txt",
      "foo.local",
      "x.lnk",
      "x.{abc}",
      "desktop.ini",
      "a\u200bb",
      "家庭👨\u200d👩\u200d👧",
    ].entries()) {
      // a parent folder per case, so none of them can pass by sharing a result
      expect(await download(`T${index}/${folder}`)).toMatch(new RegExp(`^T${index}/.+/mega`));
    }
    for (const separator of ["|", ":"]) {
      expect(await download("Sep", separator)).toMatch(/^Sep\/mega\.test_shared-file/);
    }
    // a slash is a working way to get one folder per site
    for (const [index, separator] of ["/", "\\"].entries()) {
      expect(await download(`Slash${index}`, separator)).toBe(
        `Slash${index}/mega.test/shared-file.bin`
      );
    }
  } finally {
    await context.close();
    fs.rmSync(user_data_dir, { recursive: true, force: true });
  }
});

test("E17 a link on a page without referrer is filed under that page's site", async () => {
  const { context, service_worker, user_data_dir, extension_id } =
    await launch_extension_context();
  try {
    await seed_storage(context, extension_id, {
      ...empty_rules,
      site_rules: [site_rule("forum.test", "Sites/Forum")],
      settings: settings(true),
    });
    const page = await context.newPage();
    await page.goto(`${mock_hosts.forum}?post=1`);
    await page.locator("#direct-link").click();
    const [record] = await wait_for_complete(service_worker);
    expect(record).toMatchObject({
      target_folder: "Sites/Forum",
      attributed_page_url: `${mock_hosts.forum}?post=1`,
      attribution_method: "referrer",
    });
  } finally {
    await context.close();
    fs.rmSync(user_data_dir, { recursive: true, force: true });
  }
});

test("E17 the window saves the source it shows for a direct link without referrer", async () => {
  const { context, service_worker, user_data_dir, extension_id } =
    await launch_extension_context();
  try {
    await seed_storage(context, extension_id, { ...empty_rules, settings: settings(true) });
    const page = await context.newPage();
    await page.goto(`${mock_hosts.forum}?post=1`);
    await page.locator("#inquiry-link").click();
    const classify = await wait_for_classify_page(context);
    await expect(classify.locator('input[name="attribution-choice"]:checked')).toHaveValue(
      /^forum\.test::/
    );
    await expect(classify.locator("#label-source-site")).toHaveText("forum.test");
    await expect(classify.locator("#rule-name")).toHaveValue(/forum\.test/);
    await expect(classify.locator("#match-source-site")).toBeChecked();
    await classify.locator("#save-rule").click();
    await expect
      .poll(async () => (await get_local_storage(service_worker, ["rules"])).rules)
      .toMatchObject([
        { target_folder: "Sites/forum.test", matchers: { source_site: ["forum.test"] } },
      ]);
    const [record] = await get_download_records(service_worker);
    expect(record).toMatchObject({
      attributed_site: "forum.test",
      attributed_page_url: `${mock_hosts.forum}?post=1`,
    });
  } finally {
    await context.close();
    fs.rmSync(user_data_dir, { recursive: true, force: true });
  }
});

for (const button of ["#self-post", "#cdn-link"]) {
  test(`E17 a file host page without referrer keeps its own source: ${button}`, async () => {
    const { context, service_worker, user_data_dir, extension_id } =
      await launch_extension_context();
    try {
      await seed_storage(context, extension_id, {
        ...empty_rules,
        site_rules: [site_rule("forum.test", "Sites/Forum")],
        settings: settings(true),
      });
      const page = await context.newPage();
      await page.goto(mock_hosts.forum);
      await page.locator("#no-referrer-page-link").click();
      await page.waitForURL(/no-referrer-page/);
      await page.locator(button).click();
      const [record] = await wait_for_complete(service_worker);
      expect(record).toMatchObject({ attributed_site: "mega.test", host_site: "mega.test" });
      expect(record.target_folder).not.toBe("Sites/Forum");
      // the forum is offered, not applied
      const classify = await wait_for_classify_page(context);
      await expect(classify.locator(forum_radio)).toHaveCount(1);
      await expect(classify.locator(forum_radio)).not.toBeChecked();
    } finally {
      await context.close();
      fs.rmSync(user_data_dir, { recursive: true, force: true });
    }
  });
}

test("E18 a reused download id does not inherit the old record", async () => {
  const profile_dir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-ext-"));
  let context: BrowserContext | undefined;
  try {
    const first = await launch_extension_context({ profile_dir, native_downloads: true });
    context = first.context;
    await seed_storage(context, first.extension_id, { ...empty_rules, settings: settings(true) });
    const page = await context.newPage();
    await page.goto(mock_hosts.mega);
    await page.locator("#download-link").click();
    const [old_record] = await wait_for_complete(first.service_worker);
    const prompt = await wait_for_classify_page(context);
    await prompt.locator("#skip-rule").click();
    await expect
      .poll(async () => (await get_download_records(first.service_worker))[0].rule_prompt_dismissed)
      .toBe(true);
    await first.service_worker.evaluate(() => chrome.downloads.erase({}));
    await delay(1000);
    await context.close();

    const second = await launch_extension_context({ profile_dir, native_downloads: true });
    context = second.context;
    const next = await context.newPage();
    await next.goto(mock_hosts.fantia);
    await next.locator("#download-link").click();
    await wait_for_classify_page(context);
    const [record] = await get_download_records(second.service_worker);
    // the premise: the browser really handed out the same id again
    expect(record.download_id).toBe(old_record.download_id);
    expect(record).toMatchObject({ download_site: "fantia.test", rule_prompt_dismissed: false });
    expect(String(record.started_at) > String(old_record.started_at)).toBe(true);
  } finally {
    await context?.close();
    fs.rmSync(profile_dir, { recursive: true, force: true });
  }
});

test("E19 downloads of other extensions are recorded without a prompt", async () => {
  const other_extension_dir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-other-"));
  fs.writeFileSync(
    path.join(other_extension_dir, "manifest.json"),
    JSON.stringify({
      manifest_version: 3,
      name: "other",
      version: "1",
      permissions: ["downloads"],
      background: { service_worker: "other.js" },
    })
  );
  fs.writeFileSync(path.join(other_extension_dir, "other.js"), "");
  const { context, service_worker, user_data_dir, extension_id } = await launch_extension_context({
    other_extension_dir,
    native_downloads: true,
  });
  try {
    // also makes sure this extension has registered its listeners
    await seed_storage(context, extension_id, { ...empty_rules, settings: settings(true) });
    const is_other = (worker: Worker) => worker.url().endsWith("/other.js");
    const other =
      context.serviceWorkers().find(is_other) ??
      (await context.waitForEvent("serviceworker", { predicate: is_other }));
    await other.evaluate(
      (url) => chrome.downloads.download({ url, filename: "Album/001.bin" }),
      `${mock_hosts.mega}files/shared-file.bin`
    );
    const [record] = await wait_for_complete(service_worker);
    expect(record.is_unclassified).toBe(true);
    await delay(1500);
    expect(find_classify_pages(context)).toHaveLength(0);

    // still available by hand, also with automatic prompts turned off
    await seed_storage(context, extension_id, { ...empty_rules, settings: settings(false) });
    await open_rule_from_popup(context, extension_id);
  } finally {
    await context.close();
    fs.rmSync(user_data_dir, { recursive: true, force: true });
    fs.rmSync(other_extension_dir, { recursive: true, force: true });
  }
});

test("E20 the default choice for direct links from two sites keeps each site", async () => {
  const { context, service_worker, user_data_dir, extension_id } =
    await launch_extension_context();
  try {
    await seed_storage(context, extension_id, { ...empty_rules, settings: settings(true) });
    const checked = 'input[name="attribution-choice"]:checked';
    const save_default = async (site: string, count: number) => {
      const classify = await wait_for_classify_page(context);
      await expect(classify.locator(checked)).toHaveValue(new RegExp(`^${site}::`));
      await classify.locator("#save-rule").click();
      await expect
        .poll(async () => (await get_local_storage(service_worker, ["rules"])).rules)
        .toHaveLength(count);
      await expect.poll(() => find_classify_pages(context).length).toBe(0);
    };
    for (const [index, site] of (["blog", "forum"] as const).entries()) {
      const page = await context.newPage();
      await page.goto(mock_hosts[site]);
      await page.locator("#inquiry-link").click();
      // the first rule must not classify the second download, or no window would open
      await save_default(`${site}.test`, index + 1);
    }
    const sites = (await get_download_records(service_worker)).map((item) => item.attributed_site);
    expect(sites.sort()).toEqual(["blog.test", "forum.test"]);
    expect((await get_local_storage(service_worker, ["rules"])).rules).toMatchObject([
      { target_folder: "Sites/blog.test", matchers: { source_site: ["blog.test"] } },
      { target_folder: "Sites/forum.test", matchers: { source_site: ["forum.test"] } },
    ]);

    // a page of the file host: nobody chose blog.test or forum.test there
    const page = await open_mega_from_forum(context);
    await page.locator("#download-link").click();
    await save_default("mega.test", 3);
  } finally {
    await context.close();
    fs.rmSync(user_data_dir, { recursive: true, force: true });
  }
});

test("E20 an explicit choice is preselected on the file host, not for a direct link", async () => {
  const { context, user_data_dir, extension_id } = await launch_extension_context();
  try {
    await seed_storage(context, extension_id, { ...empty_rules, settings: settings(false) });
    const blog_radio = 'input[name="attribution-choice"][value^="blog.test::"]';
    const page = await context.newPage();
    for (const preselected of [false, true]) {
      await page.goto(mock_hosts.blog);
      await page.locator("#outbound-link").click();
      await page.waitForURL(/mega\.test/);
      await page.locator("#download-link").click();
      const classify = await wait_for_classify_page(context);
      await expect(classify.locator(blog_radio)).toBeChecked({ checked: preselected });
      await classify.locator(blog_radio).check();
      await classify.locator("#confirm-attribution").click();
      await expect(classify.locator(blog_radio)).toHaveCount(0);
      await classify.close();
    }
    await page.goto(mock_hosts.forum);
    await page.locator("#inquiry-link").click();
    const classify = await wait_for_classify_page(context);
    await expect(classify.locator(forum_radio)).toBeChecked();
  } finally {
    await context.close();
    fs.rmSync(user_data_dir, { recursive: true, force: true });
  }
});

test("E21 a file link redirected to a waiting page is not filed under the forum", async () => {
  const { context, service_worker, user_data_dir, extension_id } =
    await launch_extension_context();
  try {
    await seed_storage(context, extension_id, {
      ...empty_rules,
      site_rules: [site_rule("forum.test", "Sites/Forum")],
      settings: settings(true),
    });
    const page = await context.newPage();
    await page.goto(mock_hosts.forum);
    await page.locator("#gated-link").click();
    await page.waitForURL(/\/wait$/);
    await page.locator("#grant").click();
    const [record] = await wait_for_complete(service_worker);
    // the premise: the file came from the address the forum links to
    expect(record.download_url).toBe(`${mock_hosts.mega}gated-file`);
    expect(record.attributed_site).toBe("mega.test");
    expect(record.target_folder).not.toBe("Sites/Forum");
  } finally {
    await context.close();
    fs.rmSync(user_data_dir, { recursive: true, force: true });
  }
});

test("E22 a middle click on a file link uses the page it was made on", async () => {
  const { context, service_worker, user_data_dir, extension_id } =
    await launch_extension_context();
  try {
    await seed_storage(context, extension_id, { ...empty_rules, settings: settings(false) });
    const page = await context.newPage();
    const pages = [`${mock_hosts.forum}?post=1`, `${mock_hosts.forum}?post=2`, mock_hosts.blog];
    for (const [index, url] of pages.entries()) {
      await page.goto(url);
      await page.locator("#direct-link").click({ button: index ? "middle" : "left" });
      const records = await wait_for_complete(service_worker, index + 1);
      expect(records.map((item) => item.attributed_page_url).sort()).toEqual(
        pages.slice(0, index + 1).sort()
      );
    }

    // a right click only opens a menu
    const clicks = () =>
      service_worker.evaluate(async () => {
        const stored = await chrome.storage.session.get("pending_attributions");
        return (stored.pending_attributions as unknown[]).length;
      });
    const before = await clicks();
    await page.locator("#direct-link").click({ button: "right" });
    await delay(500);
    expect(await clicks()).toBe(before);
  } finally {
    await context.close();
    fs.rmSync(user_data_dir, { recursive: true, force: true });
  }
});
