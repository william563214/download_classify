import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type BrowserContext, type Page, type Worker } from "@playwright/test";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repo_root = path.resolve(__dirname, "../..");

export const mock_port = 18765;
export const mock_hosts = {
  fantia: `http://fantia.test:${mock_port}/`,
  fanbox: `http://fanbox.test:${mock_port}/`,
  mega: `http://mega.test:${mock_port}/`,
  forum: `http://forum.test:${mock_port}/`,
  blog: `http://blog.test:${mock_port}/`,
} as const;

const host_resolver_rules = [
  `MAP fantia.test 127.0.0.1`,
  `MAP fanbox.test 127.0.0.1`,
  `MAP mega.test 127.0.0.1`,
  `MAP forum.test 127.0.0.1`,
  `MAP blog.test 127.0.0.1`,
  `MAP cdn.test 127.0.0.1`,
  `MAP *.fanbox.test 127.0.0.1`,
].join(",");

export function dist_path(): string {
  return path.join(repo_root, "dist");
}

export function assert_dist_ready(): void {
  const manifest = path.join(dist_path(), "manifest.json");
  if (!fs.existsSync(manifest)) {
    throw new Error("dist/manifest.json missing — run npm run build first");
  }
}

/**
 * Playwright normally overrides the download path, so Chromium never fires
 * onDeterminingFilename. native_downloads restores the browser's own behavior
 * (files land in downloads_dir), but download.saveAs() no longer works.
 */
export async function launch_extension_context({
  native_downloads = false,
  profile_dir,
  other_extension_dir,
}: {
  native_downloads?: boolean;
  /** Reuse a profile, to test what survives a browser restart. */
  profile_dir?: string;
  /** Another unpacked extension to load next to this one. */
  other_extension_dir?: string;
} = {}): Promise<{
  context: BrowserContext;
  user_data_dir: string;
  downloads_dir: string;
  extension_id: string;
  service_worker: Worker;
}> {
  assert_dist_ready();
  const user_data_dir =
    profile_dir ?? fs.mkdtempSync(path.join(os.tmpdir(), "dc-ext-"));
  const downloads_dir = path.join(user_data_dir, "downloads");
  fs.mkdirSync(downloads_dir, { recursive: true });
  if (native_downloads) {
    // keep native downloads out of the real user's download folder
    const preferences = path.join(user_data_dir, "Default", "Preferences");
    if (!fs.existsSync(preferences)) {
      fs.mkdirSync(path.dirname(preferences), { recursive: true });
      fs.writeFileSync(
        preferences,
        JSON.stringify({
          download: { default_directory: downloads_dir, prompt_for_download: false },
          savefile: { default_directory: downloads_dir },
        })
      );
    }
  }
  const extensions = [dist_path(), other_extension_dir].filter(Boolean).join(",");

  const headed = process.env.E2E_HEADED === "1" || Boolean(process.env.DISPLAY);
  const context = await chromium.launchPersistentContext(user_data_dir, {
    // MV3 extensions: prefer headed/xvfb; otherwise try headless=new
    headless: !headed,
    // the default headless shell cannot load extensions
    ...(headed ? {} : { channel: "chromium" }),
    acceptDownloads: true,
    downloadsPath: downloads_dir,
    // macOS: Chromium otherwise drops temp files in the real ~/Downloads
    env: { ...process.env, HOME: user_data_dir, CFFIXED_USER_HOME: user_data_dir },
    args: [
      `--disable-extensions-except=${extensions}`,
      `--load-extension=${extensions}`,
      `--host-resolver-rules=${host_resolver_rules}`,
      // plain-http downloads otherwise wait for the user to confirm them
      `--unsafely-treat-insecure-origin-as-secure=${Object.values(mock_hosts).join(",")}`,
      "--no-first-run",
      "--no-default-browser-check",
      ...(headed ? [] : ["--headless=new"]),
    ],
  });

  const is_own_worker = (worker: Worker) => worker.url().includes("/src/background/");
  let service_worker = context.serviceWorkers().find(is_own_worker);
  if (!service_worker) {
    service_worker = await context.waitForEvent("serviceworker", {
      timeout: 30_000,
      predicate: is_own_worker,
    });
  }

  // the import at install writes back the settings it read before, over seeded ones
  await service_worker.evaluate(async () => {
    while (!(await chrome.storage.local.get("settings")).settings?.history_imported) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  });

  if (native_downloads) {
    const session = await context.newCDPSession(context.pages()[0] ?? (await context.newPage()));
    await session.send("Browser.setDownloadBehavior", { behavior: "default", eventsEnabled: true });
  }

  const extension_id = new URL(service_worker.url()).host;
  return { context, user_data_dir, downloads_dir, extension_id, service_worker };
}

export async function seed_storage(
  context: BrowserContext,
  extension_id: string,
  payload: Record<string, unknown>
): Promise<void> {
  const page = await context.newPage();
  try {
    await page.goto(`chrome-extension://${extension_id}/src/popup/popup.html`, {
      waitUntil: "domcontentloaded",
    });
    await page.evaluate(async (data) => {
      await chrome.storage.local.set(data);
      await chrome.runtime.sendMessage({ type: "REFRESH_CACHE" });
    }, payload);
  } finally {
    await page.close();
  }
}

export async function get_local_storage(
  service_worker: Worker,
  keys: string[]
): Promise<Record<string, unknown>> {
  return service_worker.evaluate(async (storage_keys) => {
    return chrome.storage.local.get(storage_keys);
  }, keys);
}

export async function get_download_records(
  target: Worker | Page
): Promise<Array<Record<string, unknown>>> {
  return target.evaluate(async () => {
    return new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
      const request = indexedDB.open("download_classify_db", 1);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("download_records")) {
          resolve([]);
          return;
        }
        const tx = db.transaction("download_records", "readonly");
        const store = tx.objectStore("download_records");
        const get_all = store.getAll();
        get_all.onsuccess = () => resolve(get_all.result as Array<Record<string, unknown>>);
        get_all.onerror = () => reject(get_all.error);
      };
    });
  });
}

export type chrome_download_snapshot = {
  id: number;
  filename: string;
  url: string;
  state: string;
};

export async function get_chrome_downloads(
  service_worker: Worker
): Promise<chrome_download_snapshot[]> {
  return service_worker.evaluate(async () => {
    const items = await chrome.downloads.search({});
    return items.map((item) => ({
      id: item.id,
      filename: item.filename ?? "",
      url: item.url,
      state: item.state ?? "",
    }));
  });
}

export async function require_chrome_download(
  service_worker: Worker,
  url_substr: string,
  timeout_ms = 20_000
): Promise<chrome_download_snapshot> {
  const started = Date.now();
  while (Date.now() - started < timeout_ms) {
    const items = await get_chrome_downloads(service_worker);
    const match = items.find((item) => item.url.includes(url_substr) && item.filename);
    if (match) {
      return match;
    }
    await delay(250);
  }
  throw new Error(`timed out waiting for chrome.downloads item containing ${url_substr}`);
}

export async function install_download_mutation_probe(service_worker: Worker): Promise<void> {
  await service_worker.evaluate(() => {
    const g = globalThis as typeof globalThis & {
      __dc_download_mutations?: Array<{ api: string; args: unknown[] }>;
    };
    g.__dc_download_mutations = [];
    const downloads = chrome.downloads as typeof chrome.downloads & {
      move?: (...args: unknown[]) => unknown;
      erase?: (...args: unknown[]) => unknown;
    };
    for (const api of ["move", "erase"] as const) {
      const original = downloads[api];
      if (typeof original !== "function") {
        continue;
      }
      downloads[api] = ((...args: unknown[]) => {
        g.__dc_download_mutations!.push({ api, args });
        return (original as (...inner: unknown[]) => unknown).apply(downloads, args);
      }) as typeof original;
    }
  });
}

export async function get_download_mutations(
  service_worker: Worker
): Promise<Array<{ api: string; args: unknown[] }>> {
  return service_worker.evaluate(() => {
    const g = globalThis as typeof globalThis & {
      __dc_download_mutations?: Array<{ api: string; args: unknown[] }>;
    };
    return g.__dc_download_mutations ?? [];
  });
}

/** Hard assert: confirm-attribution / save-rule must not relocate the completed download. */
export async function assert_download_not_moved(
  service_worker: Worker,
  before: chrome_download_snapshot
): Promise<void> {
  if (!before.filename) {
    throw new Error("assert_download_not_moved requires a non-empty before.filename");
  }
  const after_items = await get_chrome_downloads(service_worker);
  const after = after_items.find((item) => item.id === before.id);
  if (!after) {
    throw new Error(`download id ${before.id} disappeared after action (possible erase/move)`);
  }
  if (!after.filename) {
    throw new Error(`download id ${before.id} lost filename after action`);
  }
  if (after.filename !== before.filename) {
    throw new Error(
      `download path changed after action (must not move file):\n before: ${before.filename}\n after:  ${after.filename}`
    );
  }
  const mutations = await get_download_mutations(service_worker);
  const forbidden = mutations.filter((item) => item.api === "move" || item.api === "erase");
  if (forbidden.length) {
    throw new Error(`forbidden chrome.downloads mutations: ${JSON.stringify(forbidden)}`);
  }
}

/** Wait for a completed download and return its path relative to downloads_dir. */
export async function wait_for_saved_path(
  service_worker: Worker,
  downloads_dir: string,
  url_substr: string,
  timeout_ms = 20_000
): Promise<string> {
  const started = Date.now();
  while (Date.now() - started < timeout_ms) {
    const items = await get_chrome_downloads(service_worker);
    const match = items.find((item) => item.url.includes(url_substr) && item.state === "complete");
    if (match) {
      return path
        .relative(fs.realpathSync(downloads_dir), fs.realpathSync(match.filename))
        .split(path.sep)
        .join("/");
    }
    await delay(250);
  }
  throw new Error(`timed out waiting for completed download containing ${url_substr}`);
}

export async function wait_for_download_record(
  service_worker: Worker,
  predicate: (record: Record<string, unknown>) => boolean,
  timeout_ms = 20_000
): Promise<Record<string, unknown>> {
  const started = Date.now();
  while (Date.now() - started < timeout_ms) {
    const records = await get_download_records(service_worker);
    const match = records.find((record) => predicate(record));
    if (match) {
      return match;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("timed out waiting for download record");
}

export function find_classify_pages(context: BrowserContext) {
  return context.pages().filter((page) => page.url().includes("classify.html"));
}

export async function wait_for_classify_page(context: BrowserContext, timeout_ms = 40_000) {
  const existing = find_classify_pages(context)[0];
  if (existing) {
    await existing.waitForLoadState("domcontentloaded");
    return existing;
  }

  const deadline = Date.now() + timeout_ms;
  const page_wait = context
    .waitForEvent("page", {
      timeout: timeout_ms,
      predicate: (candidate) => candidate.url().includes("classify.html"),
    })
    .catch(() => null);

  while (Date.now() < deadline) {
    const found = find_classify_pages(context)[0];
    if (found) {
      await found.waitForLoadState("domcontentloaded");
      return found;
    }
    await delay(200);
  }

  const page = await page_wait;
  if (page) {
    await page.waitForLoadState("domcontentloaded");
    return page;
  }

  throw new Error("timed out waiting for classify page");
}

export async function delay(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export async function trigger_download_and_wait(page_url: string, context: BrowserContext) {
  const page = await context.newPage();
  await page.goto(page_url, { waitUntil: "domcontentloaded" });
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 30_000 }),
    page.locator("#download-link").click(),
  ]);
  return { page, download };
}

/** Force-stop the extension service worker, like the browser does when it is idle. */
export async function stop_service_worker(
  context: BrowserContext,
  extension_id: string
): Promise<void> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extension_id}/icons/icon16.png`);
  const session = await context.newCDPSession(page);
  // Playwright emits no worker event on stop/restart, so watch the CDP status
  const stopped = new Promise<void>((resolve) => {
    session.on("ServiceWorker.workerVersionUpdated", ({ versions }) => {
      if (versions.some((item) => item.runningStatus === "stopped")) {
        resolve();
      }
    });
  });
  await session.send("ServiceWorker.enable");
  await session.send("ServiceWorker.stopAllWorkers");
  await stopped;
  await page.close();
}
