import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AttributionCandidate } from "../../src/shared/attribution-candidate";
import type { DownloadRecord } from "../../src/shared/types";

type listener = (...args: any[]) => unknown;

const records = new Map<number, DownloadRecord>();
const saved_candidates = new Map<number, AttributionCandidate[]>();
let release_storage: () => void;
let fail_storage: (error: Error) => void;
let prompt_enabled = false;
let write_error: Error | null = null;
let failing_rule_reads = 0;
let tab_starts: Record<number, string> = {};

async function session_or_local_write(): Promise<void> {
  if (write_error) {
    throw write_error;
  }
}

vi.mock("../../src/shared/storage", async () => {
  const { default_settings } = await import("../../src/shared/constants");
  const { select_confirmed_source_sites } = await vi.importActual<
    typeof import("../../src/shared/storage")
  >("../../src/shared/storage");
  return {
    init_storage: () =>
      new Promise<void>((resolve, reject) => {
        release_storage = resolve;
        fail_storage = reject;
      }),
    get_settings: async () => ({
      ...default_settings,
      rename: { ...default_settings.rename, add_source_domain: false },
      attribution: {
        ...default_settings.attribution,
        inquiry_sites: [...default_settings.attribution.inquiry_sites, "mega.test"],
      },
      unclassified_prompt: { enabled: prompt_enabled },
    }),
    get_rules: async () => {
      if (failing_rule_reads > 0) {
        failing_rule_reads -= 1;
        throw new Error("read failed");
      }
      return [];
    },
    get_site_rules: async () => [
      {
        id: "fantia",
        name: "Fantia",
        host: "fantia.test",
        target_folder: "Sites/Fantia",
        match_target: "download",
        priority: 1,
        enabled: true,
      },
      {
        id: "forum",
        name: "Forum",
        host: "forum.test",
        target_folder: "Sites/Forum",
        match_target: "source",
        priority: 2,
        enabled: true,
      },
    ],
    get_extension_rules: async () => [],
    get_pending_attributions: async () => [],
    get_tab_sources: async () => ({}),
    get_tab_referrers: async () => ({}),
    get_tab_starts: async () => ({ ...tab_starts }),
    save_tab_starts: async (starts: Record<number, string>) => {
      tab_starts = { ...starts };
    },
    save_attribution_candidates: async (id: number, candidates: AttributionCandidate[]) => {
      await session_or_local_write();
      saved_candidates.set(id, candidates);
    },
    get_confirmed_source_sites: async (host: string, download_site: string) =>
      select_confirmed_source_sites([...records.values()], host, download_site),
    save_settings: async () => undefined,
    get_all_download_ids: async () => new Set(records.keys()),
    save_site_rules: session_or_local_write,
    save_rules: session_or_local_write,
    save_pending_attributions: async () => undefined,
    save_tab_referrers: async () => undefined,
    save_tab_sources: async () => undefined,
    get_attribution_candidates: async (id: number) => saved_candidates.get(id) ?? [],
    get_download_record: async (id: number) => records.get(id) ?? null,
    upsert_download_record: async (record: DownloadRecord) => {
      records.set(record.download_id, record);
    },
    update_download_attribution: async (
      id: number,
      attributed_site: string,
      attributed_page_url: string,
      attributed_page_title: string,
      attribution_method: DownloadRecord["attribution_method"],
      attribution_confidence: DownloadRecord["attribution_confidence"]
    ) => {
      await session_or_local_write();
      records.set(id, {
        ...records.get(id)!,
        attributed_site,
        attributed_page_url,
        attributed_page_title,
        attribution_method,
        attribution_confidence,
      });
    },
    mark_attribution_inquiry_dismissed: async () => undefined,
  };
});

const item = {
  id: 1,
  url: "http://fantia.test/a.bin",
  finalUrl: "http://fantia.test/a.bin",
  referrer: "http://fantia.test/",
  filename: "a.bin",
  startTime: "2026-01-01T00:00:00.000Z",
  state: "in_progress",
};

describe("service worker startup", () => {
  let listeners: Record<string, listener[]>;
  let found: Record<string, unknown>[];
  const create_window = vi.fn(async (_options: { url: string }) => ({ id: 77 }));
  const query_tabs = vi.fn(async (): Promise<unknown[]> => []);

  beforeEach(async () => {
    vi.resetModules();
    records.clear();
    saved_candidates.clear();
    create_window.mockClear();
    query_tabs.mockReset().mockResolvedValue([]);
    found = [{ ...item, state: "complete" }];
    listeners = {};
    prompt_enabled = false;
    write_error = null;
    failing_rule_reads = 0;
    tab_starts = {};
    const event = (name: string) => ({
      addListener: (fn: listener) => (listeners[name] ??= []).push(fn),
    });
    Object.assign(chrome, {
      downloads: {
        onDeterminingFilename: event("determining"),
        onCreated: event("created"),
        onChanged: event("changed"),
        search: async () => found,
      },
      tabs: {
        onCreated: event("tab_created"),
        onRemoved: event("tab_removed"),
        query: query_tabs,
      },
      webNavigation: {
        onBeforeNavigate: event("before_navigate"),
        onCommitted: event("committed"),
      },
      windows: { onRemoved: event("window_removed"), create: create_window },
      runtime: {
        onInstalled: event("installed"),
        onMessage: event("message"),
        getURL: (path: string) => path,
      },
    });
    await import("../../src/background/service-worker");
  });

  it("registers every listener before storage is ready", () => {
    expect(Object.keys(listeners).sort()).toEqual([
      "before_navigate",
      "changed",
      "committed",
      "created",
      "determining",
      "installed",
      "message",
      "tab_created",
      "tab_removed",
      "window_removed",
    ]);
  });

  it("classifies a download whose events arrive before the caches load", async () => {
    const suggest = vi.fn();
    expect(listeners.determining[0](item, suggest)).toBe(true);
    listeners.created[0](item);
    listeners.changed[0]({ id: 1, state: { current: "complete" } });
    expect(suggest).not.toHaveBeenCalled();

    release_storage();
    await vi.waitFor(() => expect(records.get(1)?.state).toBe("complete"));

    expect(suggest).toHaveBeenCalledExactlyOnceWith({
      filename: "Sites/Fantia/a.bin",
      conflictAction: "uniquify",
    });
    expect(records.get(1)).toMatchObject({
      matched_rule_id: "site:fantia",
      is_unclassified: false,
    });
  });

  it("releases the download when startup fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const suggest = vi.fn();
    listeners.determining[0](item, suggest);
    fail_storage(new Error("storage unavailable"));
    await vi.waitFor(() => expect(suggest).toHaveBeenCalledExactlyOnceWith());
  });

  const send = (message: unknown, sender = {}) =>
    new Promise((resolve) => {
      for (const listener of listeners.message) {
        listener(message, sender, resolve);
      }
    });
  const click = (from_site: string, to_url: string, page = "/post/1") => {
    void send({
      type: "LINK_CLICKED",
      from_site,
      from_page_url: `http://${from_site}${page}`,
      from_page_title: "Post",
      to_url,
    });
  };
  /** Fires the events of one download in the browser's order and waits for the record. */
  const run_download = async (fields: Record<string, unknown>) => {
    const download = { ...item, ...fields };
    found = [{ ...download, state: "complete" }];
    const suggest = vi.fn();
    listeners.determining[0](download, suggest);
    listeners.created[0]({ ...download, filename: "" });
    await vi.waitFor(() => expect(suggest).toHaveBeenCalled());
    listeners.changed[0]({ id: download.id, state: { current: "complete" } });
    await vi.waitFor(() => expect(records.get(download.id)?.state).toBe("complete"));
    await settle();
    return { path: suggest.mock.calls[0][0].filename, record: records.get(download.id)! };
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

  it("keeps the classification made while onCreated was still resolving", async () => {
    let release_tabs: (tabs: unknown[]) => void = () => undefined;
    query_tabs.mockImplementationOnce(() => new Promise((resolve) => (release_tabs = resolve)));
    release_storage();
    await settle();

    const no_referrer = { ...item, referrer: "" };
    listeners.created[0]({ ...no_referrer, filename: "" });
    await vi.waitFor(() => expect(query_tabs).toHaveBeenCalled());
    const suggest = vi.fn();
    listeners.determining[0](no_referrer, suggest);
    await vi.waitFor(() => expect(suggest).toHaveBeenCalled());
    release_tabs([]);

    await vi.waitFor(() => expect(records.get(1)).toBeDefined());
    expect(records.get(1)?.original_filename).toBe("a.bin");
  });

  it("does not inherit a record whose download id was reused", async () => {
    release_storage();
    await run_download({});
    records.set(1, {
      ...records.get(1)!,
      rule_prompt_dismissed: true,
      attribution_inquiry_dismissed: true,
      imported: true,
    });

    const { record } = await run_download({
      url: "http://other.test/b.bin",
      finalUrl: "http://other.test/b.bin",
      referrer: "http://other.test/",
      filename: "b.bin",
      startTime: "2026-02-01T00:00:00.000Z",
    });
    expect(record).toMatchObject({
      original_filename: "b.bin",
      started_at: "2026-02-01T00:00:00.000Z",
      rule_prompt_dismissed: false,
      attribution_inquiry_dismissed: false,
      imported: false,
    });
  });

  it("keeps the attribution of a download that outlives the worker's memory", async () => {
    release_storage();
    const { record } = await run_download({});
    records.set(1, {
      ...record,
      state: "in_progress",
      attributed_site: "forum.test",
      attributed_page_url: "http://forum.test/post/1",
    });
    listeners.changed[0]({ id: 1, state: { current: "complete" } });
    await vi.waitFor(() => expect(records.get(1)?.state).toBe("complete"));
    expect(records.get(1)?.attributed_page_url).toBe("http://forum.test/post/1");
  });

  it("imports history by id and start time", async () => {
    release_storage();
    await run_download({});
    found = [{ ...item, state: "complete" }];
    expect(await send({ type: "IMPORT_HISTORY", force: true })).toMatchObject({
      imported: 0,
      skipped: 1,
    });
    const other_url = "http://other.test/b.bin";
    found = [
      {
        ...item,
        state: "complete",
        startTime: "2026-02-01T00:00:00.000Z",
        url: other_url,
        finalUrl: other_url,
      },
    ];
    expect(await send({ type: "IMPORT_HISTORY", force: true })).toMatchObject({
      imported: 1,
      skipped: 0,
    });
    expect(records.get(1)?.started_at).toBe("2026-02-01T00:00:00.000Z");
  });

  it("opens the rule window on request even when automatic prompts are off", async () => {
    release_storage();
    await run_download({});
    expect(create_window).not.toHaveBeenCalled();
    await send({ type: "OPEN_CLASSIFY_PROMPT", download_id: 1 });
    expect(create_window).toHaveBeenCalledOnce();
  });

  it.each([
    ["same host", "https://mega.nz/a.zip", "https://mega.nz/a.zip", "https://mega.nz/", "mega.nz"],
    ["redirect", "https://mega.nz/a.zip", "https://cdn.test/a.zip", "https://mega.nz/", "mega.nz"],
    ["redirect without referrer", "https://mega.nz/a.zip", "https://cdn.test/a.zip", "", "mega.nz"],
    ["blob", "blob:https://mega.nz/1", "blob:https://mega.nz/1", "https://mega.nz/", "mega.nz"],
    [
      "sibling subdomain",
      "https://download1.mediafire.com/a.zip",
      "https://download1.mediafire.com/a.zip",
      "https://www.mediafire.com/",
      "www.mediafire.com",
    ],
  ])("asks for the source of a file host download: %s", async (_name, url, finalUrl, referrer, host) => {
    release_storage();
    click("forum.test", `https://${host}/file/1`);
    const { record } = await run_download({ url, finalUrl, referrer, filename: "a.zip" });
    expect(record.host_site).toBe(host);
    expect(saved_candidates.get(1)).toContainEqual(
      expect.objectContaining({ site: "forum.test", method: "link_click" })
    );
    // choosing A for B stays the user's decision
    expect(record.attributed_site).not.toBe("forum.test");
    expect(create_window).toHaveBeenCalledOnce();
  });

  it("does not ask outside the inquiry sites", async () => {
    release_storage();
    await run_download({});
    expect(saved_candidates.size).toBe(0);
    expect(create_window).not.toHaveBeenCalled();
  });

  it("records but does not prompt for downloads started by another extension", async () => {
    release_storage();
    const { record } = await run_download({
      url: "https://mega.nz/a.zip",
      finalUrl: "https://mega.nz/a.zip",
      referrer: "https://mega.nz/",
      filename: "a.zip",
      byExtensionId: "other",
    });
    expect(record).toMatchObject({ is_unclassified: true, rule_prompt_dismissed: false });
    expect(create_window).not.toHaveBeenCalled();
    await send({ type: "OPEN_CLASSIFY_PROMPT", download_id: 1 });
    expect(create_window).toHaveBeenCalledOnce();
  });

  const cdn_file = "http://cdn.test/a.bin";

  it.each([
    ["no referrer", ""],
    ["origin-only referrer", "http://forum.test/"],
  ])("uses the page whose link started the download: %s", async (_name, referrer) => {
    release_storage();
    click("forum.test", cdn_file);
    const { path, record } = await run_download({ url: cdn_file, finalUrl: cdn_file, referrer });
    expect(path).toBe("Sites/Forum/a.bin");
    expect(record).toMatchObject({
      attributed_site: "forum.test",
      attributed_page_url: "http://forum.test/post/1",
      // link_click is reserved for sources the user confirmed
      attribution_method: "referrer",
      referrer_url: referrer,
    });
  });

  it("ignores an earlier click when the referrer names another page's site", async () => {
    release_storage();
    click("forum.test", cdn_file);
    const { record } = await run_download({
      url: cdn_file,
      finalUrl: cdn_file,
      referrer: "http://blog.test/",
    });
    expect(record.attributed_site).toBe("blog.test");
  });

  const page_loaded = (url: string) =>
    listeners.committed[0]({ frameId: 0, tabId: 5, transitionType: "link", url });
  const mega_file = { url: "https://mega.nz/a.zip", finalUrl: "https://mega.nz/a.zip" };

  it.each([
    ["direct link", mega_file],
    ["redirect to a CDN", { ...mega_file, finalUrl: "https://cdn.test/a.zip" }],
  ])("offers the recorded source first without a referrer: %s", async (_name, urls) => {
    release_storage();
    click("forum.test", mega_file.url);
    const { record } = await run_download({ ...urls, referrer: "" });
    expect(record.attributed_site).toBe("forum.test");
    expect(saved_candidates.get(1)?.[0]).toMatchObject({
      site: "forum.test",
      page_url: "http://forum.test/post/1",
    });
  });

  it("offers the recorded source first when it is the page in the active tab", async () => {
    release_storage();
    query_tabs.mockResolvedValue([{ id: 5, url: "https://mega.nz/file/1", title: "File" }]);
    await run_download({ ...mega_file, referrer: "" });
    expect(saved_candidates.get(1)?.[0]).toMatchObject({
      site: "mega.nz",
      page_url: "https://mega.nz/file/1",
    });
  });

  it("does not reuse a click that opened a page as the source of a later download", async () => {
    release_storage();
    click("forum.test", mega_file.url);
    page_loaded(mega_file.url);
    // the page has no referrer policy and posts a form to its own address
    const { record } = await run_download({ ...mega_file, referrer: "" });
    expect(record.attributed_site).toBe("mega.nz");
    expect(saved_candidates.get(1)).toContainEqual(expect.objectContaining({ site: "forum.test" }));
  });

  /** Loads a page the way the browser does; it may commit another address after a redirect. */
  const navigation_started = (url: string, fields = {}) =>
    listeners.before_navigate?.[0]({ frameId: 0, tabId: 5, url, ...fields });
  const restart_worker = async () => {
    await settle();
    vi.resetModules();
    listeners = {};
    await import("../../src/background/service-worker");
    release_storage();
  };

  it("does not reuse a click whose link was redirected to a page", async () => {
    release_storage();
    click("forum.test", mega_file.url);
    navigation_started(mega_file.url);
    // frames and other tabs do not replace the address this tab started from
    navigation_started("https://ads.test/", { frameId: 3 });
    navigation_started("https://other.test/", { tabId: 6 });
    page_loaded("https://mega.nz/wait/1");
    const { record } = await run_download({ ...mega_file, referrer: "" });
    expect(record.attributed_site).toBe("mega.nz");
  });

  it("remembers where a tab started when the worker restarts before the page loads", async () => {
    release_storage();
    navigation_started(mega_file.url);
    await restart_worker();
    click("forum.test", mega_file.url);
    page_loaded("https://mega.nz/wait/1");
    const { record } = await run_download({ ...mega_file, referrer: "" });
    expect(record.attributed_site).toBe("mega.nz");
    await settle();
    expect(tab_starts).toEqual({});
  });

  it("keeps the click of a direct link, which starts a navigation but loads no page", async () => {
    release_storage();
    click("forum.test", mega_file.url);
    navigation_started(mega_file.url);
    // the next page in the same tab
    navigation_started("https://other.test/");
    page_loaded("https://other.test/");
    const { record } = await run_download({ ...mega_file, referrer: "" });
    expect(record.attributed_site).toBe("forum.test");
  });

  it("forgets where a tab started when it closes", async () => {
    release_storage();
    navigation_started(mega_file.url);
    await vi.waitFor(() => expect(tab_starts).toEqual({ 5: mega_file.url }));
    listeners.tab_removed[0](5);
    await vi.waitFor(() => expect(tab_starts).toEqual({}));
  });

  const confirm = (download_id: number, site?: string) => {
    const candidates = saved_candidates.get(download_id)!;
    const choice = site ? candidates.find((item) => item.site === site)! : candidates[0];
    return send({ type: "CONFIRM_ATTRIBUTION", download_id, selected_attribution_id: choice.id });
  };

  it("does not treat the default choice of a direct link as a confirmed source", async () => {
    release_storage();
    click("blog.test", mega_file.url);
    await run_download({ ...mega_file, referrer: "" });
    expect(await confirm(1)).toMatchObject({ ok: true });
    expect(records.get(1)).toMatchObject({
      attributed_site: "blog.test",
      attribution_method: "referrer",
      attribution_confidence: "medium",
    });

    const second = "https://mega.nz/b.zip";
    click("forum.test", second);
    await run_download({ id: 2, url: second, finalUrl: second, referrer: "" });
    expect(saved_candidates.get(2)?.[0].site).toBe("forum.test");
    await confirm(2);
    expect(records.get(2)?.attributed_site).toBe("forum.test");

    // from a page of the file host, neither forum was ever chosen by the user
    click("forum.test", "https://mega.nz/file/3");
    await run_download({ ...mega_file, id: 3, referrer: "https://mega.nz/" });
    expect(saved_candidates.get(3)?.[0].site).toBe("mega.nz");
  });

  it("uses a source the user chose only for downloads recorded under the file host", async () => {
    release_storage();
    click("blog.test", "https://mega.nz/file/1");
    await run_download({ ...mega_file, referrer: "https://mega.nz/" });
    await confirm(1, "blog.test");
    expect(records.get(1)?.attribution_method).toBe("link_click");

    // downloaded from the file host's page again
    await run_download({ ...mega_file, id: 2, referrer: "https://mega.nz/" });
    expect(saved_candidates.get(2)?.[0].site).toBe("blog.test");
    expect(records.get(2)?.attributed_site).toBe("mega.nz");

    // a direct link already names its page
    const third = "https://mega.nz/c.zip";
    click("forum.test", third);
    await run_download({ id: 3, url: third, finalUrl: third, referrer: "" });
    expect(saved_candidates.get(3)?.[0].site).toBe("forum.test");
  });

  it("asks when the file host page sends no referrer and links to another host", async () => {
    release_storage();
    click("forum.test", "https://www.mediafire.com/file/1");
    page_loaded("https://www.mediafire.com/file/1");
    const file = "https://cdn.test/a.zip";
    click("www.mediafire.com", file, "/file/1");
    const { record } = await run_download({ url: file, finalUrl: file, referrer: "" });
    expect(record.host_site).toBe("www.mediafire.com");
    expect(saved_candidates.get(1)).toContainEqual(expect.objectContaining({ site: "forum.test" }));
    expect(create_window).toHaveBeenCalledOnce();
  });

  it("does not open the window by itself when every choice is the file host", async () => {
    release_storage();
    const file = "https://cdn.test/a.zip";
    click("mega.nz", file, "/file/1");
    await run_download({ url: file, finalUrl: file, referrer: "https://mega.nz/" });
    expect(saved_candidates.get(1)?.length).toBeGreaterThan(0);
    expect(create_window).not.toHaveBeenCalled();
    await send({ type: "OPEN_CLASSIFY_PROMPT", download_id: 1 });
    expect(create_window).toHaveBeenCalledOnce();
  });

  it("keeps the classification when the worker restarts before onChanged", async () => {
    release_storage();
    await settle();
    listeners.created[0]({ ...item, filename: "" });
    await vi.waitFor(() => expect(records.get(1)).toBeDefined());
    listeners.determining[0](item, vi.fn());
    await settle();

    vi.resetModules();
    listeners = {};
    await import("../../src/background/service-worker");
    release_storage();
    listeners.changed[0]({ id: 1, state: { current: "complete" } });
    await vi.waitFor(() => expect(records.get(1)?.state).toBe("complete"));
    expect(records.get(1)).toMatchObject({
      original_filename: "a.bin",
      matched_rule_id: "site:fantia",
      is_unclassified: false,
    });
  });

  it("repairs only the start time of a record an older version kept under a reused id", async () => {
    release_storage();
    const { record } = await run_download({});
    records.set(1, {
      ...record,
      started_at: "2025-12-01T00:00:00.000Z",
      attributed_site: "forum.test",
      attribution_method: "link_click",
    });
    const confirmed = records.get(1)!;
    expect(await send({ type: "IMPORT_HISTORY", force: true })).toMatchObject({
      imported: 0,
      skipped: 1,
    });
    expect(records.get(1)).toEqual({ ...confirmed, started_at: item.startTime });
  });

  it("reads the rules again when they could not be read at startup", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    // startup and the first download fail, then storage works again
    failing_rule_reads = 2;
    release_storage();
    await vi.waitFor(() => expect(failing_rule_reads).toBe(1));

    const first = vi.fn();
    listeners.determining[0](item, first);
    // never classified with empty rules, which would use a fallback folder
    await vi.waitFor(() => expect(first).toHaveBeenCalledExactlyOnceWith());

    const second = vi.fn();
    listeners.determining[0]({ ...item, id: 2 }, second);
    await vi.waitFor(() =>
      expect(second).toHaveBeenCalledExactlyOnceWith({
        filename: "Sites/Fantia/a.bin",
        conflictAction: "uniquify",
      })
    );
  });

  it("records a download with the rules read again after a failed startup", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    failing_rule_reads = 1;
    release_storage();
    await vi.waitFor(() => expect(failing_rule_reads).toBe(0));

    listeners.created[0](item);
    await vi.waitFor(() => expect(records.get(1)?.matched_rule_id).toBe("site:fantia"));
  });

  it("still prompts when the attribution candidates cannot be stored", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    prompt_enabled = true;
    write_error = new Error("disk full");
    release_storage();
    listeners.created[0]({ ...item, url: "http://mega.test/a", finalUrl: "", state: "complete" });
    await vi.waitFor(() => expect(create_window).toHaveBeenCalledOnce());
  });

  it("answers a failed save instead of reporting success or never replying", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    write_error = new Error("disk full");
    records.set(1, { ...item, download_id: 1, download_site: "a.test" } as unknown as DownloadRecord);
    release_storage();
    await expect(
      send({
        type: "SAVE_SITE_CLASSIFICATION",
        payload: { name: "A", host: "a.test", target_folder: "A", match_target: "source" },
      })
    ).resolves.toEqual({ ok: false, error: "儲存失敗" });
    await expect(
      send({
        type: "SAVE_RULE_FROM_UNCLASSIFIED",
        payload: { download_id: 1, name: "A", target_folder: "A", priority: 1, use_download_site: true },
      })
    ).resolves.toEqual({ ok: false, error: "儲存失敗" });
    saved_candidates.set(1, [{ id: "a", site: "a.test" } as AttributionCandidate]);
    const reply = send({
      type: "CONFIRM_ATTRIBUTION",
      download_id: 1,
      selected_attribution_id: "a",
    });
    await expect(Promise.race([reply, settle().then(() => "no reply")])).resolves.toEqual({
      ok: false,
      error: "儲存失敗",
    });
  });
});
