import { default_settings } from "../shared/constants";
import {
  extract_hostname,
  urls_related,
} from "../shared/matcher";
import {
  get_confirmed_source_sites,
  get_pending_attributions,
  get_settings,
  get_tab_referrers,
  get_tab_sources,
  get_tab_starts,
  save_attribution_candidates,
  save_pending_attributions,
  save_tab_referrers,
  save_tab_sources,
  save_tab_starts,
} from "../shared/storage";
import type {
  AppSettings,
  ContentMessage,
  DownloadContext,
  DownloadRecord,
  PendingAttribution,
  TabSourceInfo,
} from "../shared/types";
import { build_context_from_urls } from "./classifier";
import {
  build_attribution_candidates,
  is_inquiry_site,
  lead_with_recorded_source,
  preselect_confirmed_candidate,
} from "./attribution-candidates";

type NavigationDetails = chrome.webNavigation.WebNavigationFramedCallbackDetails &
  Partial<chrome.webNavigation.WebNavigationTransitionCallbackDetails>;

let memory_pending: PendingAttribution[] = [];
let memory_tab_sources: Record<number, TabSourceInfo> = {};
let memory_tab_referrers: Record<number, string> = {};
/** Address each tab is loading, before redirects. */
let memory_tab_starts: Record<number, string> = {};
let memory_settings: AppSettings | null = null;

export async function init_attribution_cache(): Promise<void> {
  memory_settings = await get_settings();
  memory_pending = await get_pending_attributions();
  memory_tab_sources = await get_tab_sources();
  memory_tab_referrers = await get_tab_referrers();
  memory_tab_starts = await get_tab_starts();
}

export function refresh_settings_cache(settings: AppSettings): void {
  memory_settings = settings;
}

function prune_pending(pending: PendingAttribution[]): PendingAttribution[] {
  const now = Date.now();
  return pending.filter((item) => item.expires_at > now);
}

async function persist_pending(): Promise<void> {
  await save_pending_attributions(memory_pending);
}

async function persist_tab_sources(): Promise<void> {
  await save_tab_sources(memory_tab_sources);
}

async function persist_tab_referrers(): Promise<void> {
  await save_tab_referrers(memory_tab_referrers);
}

async function persist_tab_starts(): Promise<void> {
  await save_tab_starts(memory_tab_starts);
}

function reset_tab_context(tab_id: number, url: string): TabSourceInfo {
  const site = extract_hostname(url);
  return {
    source_site: site,
    source_page_url: url,
    source_page_title: "",
    entry_site: site,
    entry_page_url: url,
    updated_at: Date.now(),
  };
}

export async function record_link_click(message: Extract<ContentMessage, { type: "LINK_CLICKED" }>): Promise<void> {
  const settings = memory_settings ?? (await get_settings());
  const ttl_ms = settings.attribution.pending_ttl_minutes * 60 * 1000;
  const to_hostname = extract_hostname(message.to_url);
  memory_pending = prune_pending(memory_pending);

  memory_pending.push({
    from_site: message.from_site,
    from_page_url: message.from_page_url,
    from_page_title: message.from_page_title,
    to_url: message.to_url,
    to_hostname,
    clicked_at: Date.now(),
    expires_at: Date.now() + ttl_ms,
  });

  await persist_pending();
}

export async function record_page_referrer(
  message: Extract<ContentMessage, { type: "PAGE_REFERRER" }>
): Promise<void> {
  if (!message.tab_id || message.tab_id < 0 || !message.referrer) {
    return;
  }

  memory_tab_referrers[message.tab_id] = message.referrer;
  await persist_tab_referrers();
}

export async function record_tab_opener(tab: chrome.tabs.Tab): Promise<void> {
  if (!tab.id || tab.id < 0 || !tab.openerTabId || tab.openerTabId < 0) {
    return;
  }

  try {
    const opener = await chrome.tabs.get(tab.openerTabId);
    if (!opener.url) {
      return;
    }

    memory_tab_sources[tab.id] = {
      source_site: extract_hostname(opener.url),
      source_page_url: opener.url,
      source_page_title: opener.title ?? "",
      entry_site: extract_hostname(opener.url),
      entry_page_url: opener.url,
      updated_at: Date.now(),
    };
    await persist_tab_sources();
  } catch {
    // opener tab may be closed
  }
}

export async function record_navigation_start(
  details: Pick<NavigationDetails, "frameId" | "tabId" | "url">
): Promise<void> {
  if (details.frameId !== 0 || details.tabId < 0) {
    return;
  }
  memory_tab_starts[details.tabId] = details.url;
  await persist_tab_starts();
}

export async function record_navigation(details: NavigationDetails): Promise<void> {
  if (details.frameId !== 0 || details.tabId < 0) {
    return;
  }

  const start_url = memory_tab_starts[details.tabId];
  delete memory_tab_starts[details.tabId];
  // a redirect commits another address than the one that was clicked
  const opening_clicks = memory_pending.filter(
    (item) => item.to_url === details.url || item.to_url === start_url
  );
  if (opening_clicks.length) {
    for (const item of opening_clicks) {
      item.opened_page = true;
    }
    await persist_pending();
  }
  if (start_url !== undefined) {
    await persist_tab_starts();
  }

  const transition = details.transitionType;
  const is_fresh_navigation =
    transition === "typed" ||
    transition === "auto_bookmark" ||
    transition === "generated" ||
    transition === "reload";

  if (is_fresh_navigation) {
    memory_tab_sources[details.tabId] = reset_tab_context(details.tabId, details.url);
    delete memory_tab_referrers[details.tabId];
    await persist_tab_sources();
    await persist_tab_referrers();
    return;
  }

  const existing = memory_tab_sources[details.tabId];

  if (!existing) {
    memory_tab_sources[details.tabId] = reset_tab_context(details.tabId, details.url);
    await persist_tab_sources();
    return;
  }

  if (transition === "link" || transition === "form_submit") {
    const next_site = extract_hostname(details.url);
    const same_site = next_site === existing.entry_site;

    if (same_site) {
      existing.entry_page_url = details.url;
      existing.updated_at = Date.now();
      memory_tab_sources[details.tabId] = existing;
    } else {
      existing.source_site = existing.entry_site || existing.source_site;
      existing.source_page_url = existing.entry_page_url || existing.source_page_url;
      existing.entry_site = next_site;
      existing.entry_page_url = details.url;
      existing.updated_at = Date.now();
      memory_tab_sources[details.tabId] = existing;
    }
    await persist_tab_sources();
  }
}

export function download_matches_page_context(
  download_url: string,
  download_site: string,
  page_url: string,
  page_site: string
): boolean {
  if (!page_site) {
    return false;
  }
  if (download_site === page_site) {
    return true;
  }
  return urls_related(download_url, page_url);
}

/** Newest click on a link to this file, unless the referrer names another page's site. */
function find_direct_click(
  item: chrome.downloads.DownloadItem,
  referrer_site: string
): PendingAttribution | undefined {
  return [...memory_pending]
    .reverse()
    .find(
      (click) =>
        !click.opened_page &&
        (click.to_url === item.url || click.to_url === item.finalUrl) &&
        (!referrer_site || referrer_site === click.from_site)
    );
}

export function resolve_download_context_sync(
  item: chrome.downloads.DownloadItem
): DownloadContext {
  memory_pending = prune_pending(memory_pending);

  const download_url = item.finalUrl || item.url;
  const download_site = extract_hostname(download_url);

  const referrer = item.referrer ?? "";
  const referrer_site = extract_hostname(referrer);

  // Browsers cut a cross-origin referrer to the origin, or drop it. The click has the page.
  const click = find_direct_click(item, referrer_site);
  if (click) {
    return {
      ...build_context_from_urls(
        item.id,
        download_url,
        click.from_site,
        click.from_page_url,
        click.from_page_title,
        // not "link_click": that marks a source the user confirmed
        "referrer",
        "medium"
      ),
      referrer_url: referrer,
    };
  }

  if (referrer_site) {
    return build_context_from_urls(
      item.id,
      download_url,
      referrer_site,
      referrer,
      "",
      "referrer",
      "medium"
    );
  }

  return build_context_from_urls(
    item.id,
    download_url,
    download_site,
    referrer || download_url,
    "",
    "download_url_fallback",
    "low"
  );
}

export async function resolve_download_context(
  item: chrome.downloads.DownloadItem
): Promise<DownloadContext> {
  const sync_context = resolve_download_context_sync(item);
  if (sync_context.attribution_method !== "download_url_fallback") {
    return sync_context;
  }

  const { download_url, download_site } = sync_context;

  const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  for (const tab of tabs) {
    if (!tab.id || !tab.url) {
      continue;
    }

    const tab_site = extract_hostname(tab.url);
    if (download_matches_page_context(download_url, download_site, tab.url, tab_site)) {
      return build_context_from_urls(
        item.id,
        download_url,
        tab_site,
        tab.url,
        tab.title ?? "",
        "navigation_chain",
        "medium"
      );
    }
  }

  return sync_context;
}

/**
 * The inquiry site a download came from, or undefined. File hosts often serve the
 * bytes from another host or a blob: URL, so the page and the first URL count too.
 * The resolved source stands in for the page when the page sends no referrer.
 */
export function find_inquiry_host(
  item: chrome.downloads.DownloadItem,
  attributed_site: string
): string | undefined {
  const inquiry_sites = (memory_settings ?? default_settings).attribution.inquiry_sites;
  const urls = [item.referrer, item.url, item.finalUrl];
  return [attributed_site, ...urls.map((url) => extract_hostname(url ?? ""))]
    .find((site) => is_inquiry_site(site, inquiry_sites));
}

export async function store_attribution_candidates_for_download(
  item: chrome.downloads.DownloadItem,
  record: DownloadRecord
): Promise<void> {
  const settings = memory_settings ?? (await get_settings());
  const { host_site } = record;

  if (!settings.attribution.inquiry_enabled || !host_site) {
    return;
  }

  memory_pending = prune_pending(memory_pending);
  const candidates = build_attribution_candidates(
    item.finalUrl || item.url,
    host_site,
    item.referrer ?? "",
    memory_pending,
    memory_tab_sources,
    settings.attribution.pending_ttl_minutes * 60 * 1000
  );

  // a source that is not the file host itself came from this download and stays first
  const is_recorded_as_host = [host_site, record.download_site].includes(record.attributed_site);
  const confirmed_sites = is_recorded_as_host
    ? await get_confirmed_source_sites(host_site, record.download_site)
    : [];
  await save_attribution_candidates(
    item.id,
    preselect_confirmed_candidate(
      lead_with_recorded_source(candidates, record),
      confirmed_sites
    )
  );
}

export function register_attribution_listeners(ready: Promise<void>): void {
  chrome.tabs.onCreated.addListener((tab) => {
    void ready.then(() => record_tab_opener(tab));
  });

  chrome.tabs.onRemoved.addListener((tab_id) => {
    void ready.then(() => {
      delete memory_tab_sources[tab_id];
      delete memory_tab_referrers[tab_id];
      delete memory_tab_starts[tab_id];
      void persist_tab_sources();
      void persist_tab_referrers();
      void persist_tab_starts();
    });
  });

  chrome.webNavigation.onBeforeNavigate.addListener((details) => {
    void ready.then(() => record_navigation_start(details));
  });

  chrome.webNavigation.onCommitted.addListener((details) => {
    void ready.then(() => record_navigation(details as NavigationDetails));
  });

  chrome.runtime.onMessage.addListener((message: ContentMessage, sender) => {
    if (message.type === "LINK_CLICKED") {
      void ready.then(() => record_link_click(message));
    }

    if (message.type === "PAGE_REFERRER") {
      const tab_id = sender.tab?.id;
      void ready.then(() => record_page_referrer({ ...message, tab_id }));
    }
  });
}
