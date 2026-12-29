import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DownloadRecord } from "../../src/shared/types";

const quota_error = new Error("QUOTA_BYTES quota exceeded");
type callback = (result?: Record<string, unknown>) => void;

/** Like chrome: rejects the promise form, but only sets lastError for the callback form. */
function failing(done?: callback): Promise<never> | void {
  if (done) {
    done(undefined);
    return;
  }
  return Promise.reject(quota_error);
}

describe("storage errors", () => {
  beforeEach(() => {
    vi.resetModules();
    const area = {
      get: async () => ({}),
      set: (_items: unknown, done?: callback) => failing(done),
    };
    Object.assign(chrome, { storage: { local: area, session: area } });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("reports a failed write", async () => {
    const { save_rules, save_attribution_candidates } = await import("../../src/shared/storage");
    await expect(save_rules([])).rejects.toThrow("QUOTA_BYTES");
    await expect(save_attribution_candidates(1, [])).rejects.toThrow("QUOTA_BYTES");
  });

  it("still starts when the defaults cannot be written", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal("indexedDB", {
      open: () => {
        const request: { onsuccess?: () => void; result: object } = { result: {} };
        queueMicrotask(() => request.onsuccess?.());
        return request;
      },
    });
    const { init_storage } = await import("../../src/shared/storage");
    await expect(init_storage()).resolves.toBeUndefined();
  });

  it("reports a record write that is aborted at commit", async () => {
    const abort_error = new Error("aborted");
    const tx = {
      error: abort_error,
      onabort: undefined as (() => void) | undefined,
      objectStore: () => ({ put: () => queueMicrotask(() => tx.onabort?.()) }),
    };
    vi.stubGlobal("indexedDB", {
      open: () => {
        const request: { onsuccess?: () => void; result: object } = {
          result: { transaction: () => tx },
        };
        queueMicrotask(() => request.onsuccess?.());
        return request;
      },
    });
    const { upsert_download_record } = await import("../../src/shared/storage");
    const pending = new Promise((resolve) => setTimeout(() => resolve("never settled"), 20));
    await expect(
      Promise.race([upsert_download_record({ download_id: 1 } as DownloadRecord), pending])
    ).rejects.toThrow("aborted");
  });

  it("still starts when the records cannot be opened, and opens them again later", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const open = vi.fn(() => {
      const request: { onerror?: () => void; error: Error } = { error: new Error("no database") };
      queueMicrotask(() => request.onerror?.());
      return request;
    });
    vi.stubGlobal("indexedDB", { open });
    const { count_download_records, init_storage } = await import("../../src/shared/storage");
    await expect(init_storage()).resolves.toBeUndefined();
    expect(log).toHaveBeenCalled();
    await expect(count_download_records()).rejects.toThrow("no database");
    expect(open).toHaveBeenCalledTimes(2);
  });
});
