import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DownloadRecord } from "../../src/shared/types";

type listener = (...args: any[]) => unknown;

const records = new Map<number, DownloadRecord>();
let release_storage: () => void;
let fail_storage: (error: Error) => void;
let prompt_enabled = false;
let write_error: Error | null = null;
let failing_rule_reads = 0;

async function session_or_local_write(): Promise<void> {
  if (write_error) {
    throw write_error;
  }
}

vi.mock("../../src/shared/storage", async () => {
  const { default_settings } = await import("../../src/shared/constants");
  return {
    init_storage: () =>
      new Promise<void>((resolve, reject) => {
        release_storage = resolve;
        fail_storage = reject;
      }),
    get_settings: async () => ({
      ...default_settings,
      rename: { ...default_settings.rename, add_source_domain: false },
      attribution: { ...default_settings.attribution, inquiry_sites: ["mega.test"] },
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
    ],
    get_extension_rules: async () => [],
    get_pending_attributions: async () => [],
    get_tab_sources: async () => ({}),
    get_tab_referrers: async () => ({}),
    get_confirmed_source_sites: async () => [],
    save_attribution_candidates: session_or_local_write,
    save_site_rules: session_or_local_write,
    save_rules: session_or_local_write,
    save_pending_attributions: async () => undefined,
    save_tab_referrers: async () => undefined,
    save_tab_sources: async () => undefined,
    get_attribution_candidates: async () => [],
    get_download_record: async (id: number) => records.get(id) ?? null,
    upsert_download_record: async (record: DownloadRecord) => {
      records.set(record.download_id, record);
    },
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
  let open_window: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    vi.resetModules();
    records.clear();
    listeners = {};
    prompt_enabled = false;
    write_error = null;
    failing_rule_reads = 0;
    open_window = vi.fn(async () => ({ id: 7 }));
    const event = (name: string) => ({
      addListener: (fn: listener) => (listeners[name] ??= []).push(fn),
    });
    Object.assign(chrome, {
      downloads: {
        onDeterminingFilename: event("determining"),
        onCreated: event("created"),
        onChanged: event("changed"),
        search: async () => [{ ...item, state: "complete" }],
      },
      tabs: {
        onCreated: event("tab_created"),
        onRemoved: event("tab_removed"),
        query: async () => [],
      },
      webNavigation: { onCommitted: event("committed") },
      windows: { onRemoved: event("window_removed"), create: open_window },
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
    await vi.waitFor(() => expect(open_window).toHaveBeenCalledOnce());
  });

  it("answers a failed save instead of reporting success or never replying", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    write_error = new Error("disk full");
    records.set(1, { ...item, download_id: 1, download_site: "a.test" } as unknown as DownloadRecord);
    release_storage();
    const send = (message: unknown) =>
      new Promise((resolve) => {
        for (const listener of listeners.message) {
          listener(message, {}, resolve);
        }
      });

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
  });
});
