import { describe, expect, it } from "vitest";
import {
  build_attribution_candidates,
  preselect_confirmed_candidate,
} from "../../src/background/attribution-candidates";
import { select_confirmed_source_sites } from "../../src/shared/storage";
import type { DownloadRecord, PendingAttribution } from "../../src/shared/types";

const click = (from_site: string, page: string, minutes_ago: number): PendingAttribution => {
  const clicked_at = Date.now() - minutes_ago * 60_000;
  return {
    from_site,
    from_page_url: `http://${from_site}/${page}`,
    from_page_title: page,
    to_url: "http://mega.test/",
    to_hostname: "mega.test",
    clicked_at,
    expires_at: clicked_at + 600_000,
  };
};

const candidates_for = (pending: PendingAttribution[]) =>
  build_attribution_candidates(
    "http://mega.test/a.bin",
    "mega.test",
    "http://mega.test/",
    pending,
    {},
    600_000
  );

const record = (fields: Partial<DownloadRecord>) =>
  ({
    download_site: "mega.test",
    attributed_site: "forum.test",
    attribution_method: "link_click",
    started_at: "2026-01-01T00:00:00.000Z",
    ...fields,
  }) as DownloadRecord;

describe("preselect_confirmed_candidate", () => {
  it("puts a confirmed source first and labels it", () => {
    const candidates = candidates_for([click("forum.test", "1", 1)]);
    expect(candidates[0].method).toBe("referrer");

    const result = preselect_confirmed_candidate(candidates, ["forum.test"]);
    expect(result[0]).toMatchObject({ site: "forum.test", method: "link_click" });
    expect(result[0].label).toContain("先前確認過");
    expect(result).toHaveLength(candidates.length);
  });

  it("keeps the order without a click from the confirmed source", () => {
    const candidates = candidates_for([click("other.test", "1", 1)]);
    expect(preselect_confirmed_candidate(candidates, ["forum.test"])).toEqual(candidates);
    expect(preselect_confirmed_candidate(candidates, [])).toEqual(candidates);
  });

  it("prefers the most recently confirmed source that was visited this time", () => {
    const candidates = candidates_for([click("a.test", "1", 2), click("b.test", "1", 1)]);
    expect(preselect_confirmed_candidate(candidates, ["a.test", "b.test"])[0].site).toBe("a.test");
    expect(preselect_confirmed_candidate(candidates, ["gone.test", "b.test"])[0].site).toBe(
      "b.test"
    );
  });

  it("uses the latest clicked page, including a page clicked twice", () => {
    const candidates = candidates_for([
      click("forum.test", "1", 3),
      click("forum.test", "2", 2),
      click("forum.test", "1", 1),
    ]);
    expect(preselect_confirmed_candidate(candidates, ["forum.test"])[0].page_url).toBe(
      "http://forum.test/1"
    );
  });
});

describe("select_confirmed_source_sites", () => {
  it("returns distinct confirmed cross-site sources, most recent first", () => {
    const sites = select_confirmed_source_sites(
      [
        record({ attributed_site: "old.test" }),
        record({ attributed_site: "new.test", started_at: "2026-03-01T00:00:00.000Z" }),
        record({ attributed_site: "new.test", started_at: "2026-02-01T00:00:00.000Z" }),
        record({ attributed_site: "tab.test", attribution_method: "opener_tab", started_at: "2026-02-15T00:00:00.000Z" }),
      ],
      "mega.test"
    );
    expect(sites).toEqual(["new.test", "tab.test", "old.test"]);
  });

  it("compares the file host page when the bytes came from another host", () => {
    const cdn = record({ download_site: "cdn.test", host_site: "mega.test" });
    expect(select_confirmed_source_sites([cdn], "mega.test")).toEqual(["forum.test"]);
    expect(
      select_confirmed_source_sites([{ ...cdn, attributed_site: "mega.test" }], "mega.test")
    ).toEqual([]);
  });

  it("still finds records without a host page by the host that served the file", () => {
    const old = record({ download_site: "files.host.test" });
    expect(select_confirmed_source_sites([old], "www.host.test", "files.host.test")).toEqual([
      "forum.test",
    ]);
    expect(select_confirmed_source_sites([old], "www.host.test", "other.host.test")).toEqual([]);
    expect(
      select_confirmed_source_sites(
        [{ ...old, host_site: "other.test" }],
        "www.host.test",
        "files.host.test"
      )
    ).toEqual([]);
  });

  it("ignores unconfirmed, same-site and other download-site records", () => {
    expect(
      select_confirmed_source_sites(
        [
          record({ attribution_method: "referrer" }),
          record({ attribution_method: "navigation_chain" }),
          record({ attributed_site: "mega.test" }),
          record({ download_site: "dropbox.test" }),
        ],
        "mega.test"
      )
    ).toEqual([]);
  });
});
