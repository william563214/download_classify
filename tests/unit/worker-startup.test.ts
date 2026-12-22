import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DownloadRecord } from "../../src/shared/types";

type listener = (...args: any[]) => unknown;

const records = new Map<number, DownloadRecord>();
let release_storage: () => void;
let fail_storage: (error: Error) => void;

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
      unclassified_prompt: { enabled: false },
    }),
    get_rules: async () => [],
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
    save_attribution_candidates: async () => undefined,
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

  beforeEach(async () => {
    vi.resetModules();
    records.clear();
    listeners = {};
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
      windows: { onRemoved: event("window_removed") },
      runtime: { onInstalled: event("installed"), onMessage: event("message") },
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
});
