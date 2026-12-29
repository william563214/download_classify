import { default_rename } from "../shared/constants";
import { t } from "../shared/i18n";
import { build_classified_path } from "../shared/filename";
import { extract_basename } from "../shared/matcher";
import {
  get_extension_rules,
  get_rules,
  get_settings,
  get_site_rules,
  get_download_record,
  upsert_download_record,
} from "../shared/storage";
import type {
  DownloadContext,
  DownloadRecord,
  PendingClassification,
} from "../shared/types";
import {
  find_inquiry_host,
  refresh_settings_cache,
  resolve_download_context,
  store_attribution_candidates_for_download,
} from "./attribution";
import { classify_download } from "./classifier";
import { maybe_prompt_after_download } from "./unclassified-prompt";
import { is_unclassified_result } from "../shared/unclassified";
import type { ClassificationRule, ExtensionRule, RenameOptions, SiteClassificationRule } from "../shared/types";

const pending_classifications = new Map<number, PendingClassification>();

let memory_rules: ClassificationRule[] = [];
let memory_site_rules: SiteClassificationRule[] = [];
let memory_extension_rules: ExtensionRule[] = [];
let memory_rename: RenameOptions = { ...default_rename };
let cache_loaded = false;

export function get_pending_classification(download_id: number): PendingClassification | undefined {
  return pending_classifications.get(download_id);
}

export async function init_download_cache(): Promise<void> {
  const [rules, site_rules, extension_rules, settings] = await Promise.all([
    get_rules(),
    get_site_rules(),
    get_extension_rules(),
    get_settings(),
  ]);
  memory_rules = rules;
  memory_site_rules = site_rules;
  memory_extension_rules = extension_rules;
  memory_rename = settings.rename;
  refresh_settings_cache(settings);
  cache_loaded = true;
}

/** Retry a failed startup read; empty rules would file downloads into fallback folders. */
async function ensure_download_cache(): Promise<void> {
  if (!cache_loaded) {
    await init_download_cache();
  }
}

export async function refresh_download_cache(): Promise<void> {
  await init_download_cache();
}

/**
 * The stored record of this very download. Browsers reuse download ids after the
 * history is cleared, so the id alone may point at an older, unrelated download.
 */
export async function get_record_for_item(
  item: chrome.downloads.DownloadItem
): Promise<DownloadRecord | null> {
  const record = await get_download_record(item.id);
  return record?.started_at === new Date(item.startTime).toISOString() ? record : null;
}

function build_record_from_item(
  item: chrome.downloads.DownloadItem,
  pending: PendingClassification | undefined,
  existing: DownloadRecord | null,
  context: DownloadContext
): DownloadRecord {
  const incoming_state = item.state ?? "in_progress";
  const state = existing?.state === "complete" ? "complete" : incoming_state;
  const classification = pending?.classification;
  const original_basename =
    pending?.original_basename ?? existing?.original_filename ?? extract_basename(item.filename);

  return {
    ...context,
    host_site: existing?.host_site ?? find_inquiry_host(item, context.attributed_site),
    filename: extract_basename(item.filename),
    original_filename: original_basename,
    category: classification?.category ?? existing?.category ?? t("categoryOthers"),
    target_folder: classification?.target_folder ?? existing?.target_folder ?? "Others",
    matched_rule_id: classification?.matched_rule_id ?? existing?.matched_rule_id ?? null,
    is_unclassified: classification
      ? is_unclassified_result(classification, memory_rules)
      : (existing?.is_unclassified ?? true),
    rule_prompt_dismissed: existing?.rule_prompt_dismissed ?? false,
    attribution_inquiry_dismissed: existing?.attribution_inquiry_dismissed ?? false,
    mime: item.mime ?? existing?.mime ?? "",
    file_size: item.fileSize ?? existing?.file_size ?? 0,
    state,
    started_at: existing?.started_at ?? new Date(item.startTime).toISOString(),
    completed_at:
      state === "complete"
        ? existing?.completed_at ?? new Date().toISOString()
        : null,
    imported: existing?.imported ?? false,
  };
}

async function finalize_completed_download(
  item: chrome.downloads.DownloadItem,
  record: DownloadRecord
): Promise<void> {
  try {
    await store_attribution_candidates_for_download(item, record);
  } catch (error) {
    // the classification prompt does not need the candidates
    console.error("storing attribution candidates failed", error);
  }
  // another extension may start hundreds of downloads; those wait in the popup list
  if (!item.byExtensionId) {
    await maybe_prompt_after_download(record);
  }
}

export function register_download_handlers(ready: Promise<void>): void {
  // Events queued during startup are released together; run them in order so
  // onChanged never writes a record before onCreated has classified it.
  let record_queue: Promise<void> = ready;
  const enqueue = (task: () => Promise<void>): void => {
    record_queue = record_queue.then(task).catch((error) => {
      console.error("download record update failed", error);
    });
  };

  chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
    ready
      .then(ensure_download_cache)
      .then(() => apply_download_filename(item, suggest))
      .then((pending) => enqueue(() => store_classification(item, pending)))
      .catch((error) => {
        console.error("download classification failed", error);
        // the browser holds the download until suggest() is called
        suggest();
      });
    return true;
  });

  chrome.downloads.onCreated.addListener((item) => {
    enqueue(async () => {
      await ensure_download_cache();
      await handle_download_created(item);
    });
  });

  chrome.downloads.onChanged.addListener((delta) => {
    if (delta.state || delta.filename || delta.fileSize) {
      enqueue(() => handle_download_changed(delta));
    }
  });
}

async function apply_download_filename(
  item: chrome.downloads.DownloadItem,
  suggest: (result: chrome.downloads.DownloadFilenameSuggestion) => void
): Promise<PendingClassification> {
  const original_basename = extract_basename(item.filename);
  const context = await resolve_download_context(item);
  const classification = classify_download({
    context,
    filename: original_basename,
    rules: memory_rules,
    site_rules: memory_site_rules,
    extension_rules: memory_extension_rules,
  });

  const classified_path = build_classified_path(
    classification.target_folder,
    original_basename,
    context.attributed_site,
    memory_rename
  );

  const pending = { context, classification, original_basename };
  pending_classifications.set(item.id, pending);

  suggest({
    filename: classified_path,
    conflictAction: "uniquify",
  });
  return pending;
}

/** Save the classification at once: the worker may stop before the next event, e.g. in a Save As dialog. */
async function store_classification(
  item: chrome.downloads.DownloadItem,
  pending: PendingClassification
): Promise<void> {
  const existing = await get_record_for_item(item);
  if (existing?.state === "complete") {
    return;
  }
  await upsert_download_record(build_record_from_item(item, pending, existing, pending.context));
}

async function handle_download_created(item: chrome.downloads.DownloadItem): Promise<void> {
  const existing = await get_record_for_item(item);
  if (existing?.state === "complete") {
    return;
  }

  if (!pending_classifications.has(item.id)) {
    const context = await resolve_download_context(item);
    // onDeterminingFilename may have classified it meanwhile, with the real filename
    if (!pending_classifications.has(item.id)) {
      const original_basename = extract_basename(item.filename);
      const classification = classify_download({
        context,
        filename: original_basename,
        rules: memory_rules,
        site_rules: memory_site_rules,
        extension_rules: memory_extension_rules,
      });
      pending_classifications.set(item.id, { context, classification, original_basename });
    }
  }

  const pending = pending_classifications.get(item.id)!;
  const record = build_record_from_item(item, pending, existing, pending.context);

  await upsert_download_record(record);

  if (record.state === "complete") {
    await finalize_completed_download(item, record);
    pending_classifications.delete(item.id);
  }
}

async function handle_download_changed(delta: chrome.downloads.DownloadDelta): Promise<void> {
  const download_id = delta.id;
  const items = await chrome.downloads.search({ id: download_id });
  const current = items[0];
  if (!current) {
    return;
  }

  const existing = await get_record_for_item(current);
  const pending = pending_classifications.get(download_id);
  // The worker may have restarted since the download began; the stored context still
  // holds the source it was filed under, while the click behind it may have expired.
  const context = pending?.context ?? existing ?? (await resolve_download_context(current));

  const record = build_record_from_item(current, pending, existing, context);

  await upsert_download_record(record);

  if (current.state === "complete") {
    await finalize_completed_download(current, record);
  }

  if (current.state === "complete" || current.state === "interrupted") {
    pending_classifications.delete(download_id);
  }
}
