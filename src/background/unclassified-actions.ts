import { build_rule_from_form } from "../shared/rule-builder";
import { sanitize_folder } from "../shared/filename";
import { is_folder_allowed } from "../shared/form-input";
import { t } from "../shared/i18n";
import {
  get_attribution_candidates,
  get_download_record,
  get_rules,
  mark_attribution_inquiry_dismissed,
  mark_download_classified,
  save_rules,
  update_download_attribution,
} from "../shared/storage";
import type { SaveRuleFromUnclassifiedPayload } from "../shared/types";
import { init_download_cache } from "./download-handler";
import { close_classify_window, dismiss_unclassified_prompt } from "./unclassified-prompt";

async function resolve_selected_candidate(download_id: number, selected_id?: string) {
  const candidates = await get_attribution_candidates(download_id);
  return candidates.find((item) => item.id === selected_id) ?? null;
}

export async function save_selected_attribution(
  download_id: number,
  selected_attribution_id?: string
): Promise<{ ok: boolean; error?: string }> {
  const candidate = await resolve_selected_candidate(download_id, selected_attribution_id);
  if (!candidate) {
    return { ok: false, error: t("errorNoAttributionCandidates") };
  }

  await update_download_attribution(
    download_id,
    candidate.site,
    candidate.page_url,
    candidate.page_title,
    candidate.method,
    candidate.confidence
  );

  return { ok: true };
}

export async function save_rule_from_unclassified(
  payload: SaveRuleFromUnclassifiedPayload
): Promise<{ ok: boolean; error?: string }> {
  const record = await get_download_record(payload.download_id);
  if (!record) {
    return { ok: false, error: t("errorDownloadNotFound") };
  }

  if (!is_folder_allowed(payload.target_folder)) {
    return { ok: false, error: t("errorFolderInvalid", payload.target_folder) };
  }

  // no id means the source was already confirmed or never asked, so the record stands
  const candidate = await resolve_selected_candidate(
    payload.download_id,
    payload.selected_attribution_id
  );
  if (payload.selected_attribution_id && !candidate) {
    return { ok: false, error: t("errorNoAttributionCandidates") };
  }

  const record_for_rule = candidate
    ? {
        ...record,
        attributed_site: candidate.site,
        attributed_page_url: candidate.page_url,
        attributed_page_title: candidate.page_title,
        attribution_method: candidate.method,
        attribution_confidence: candidate.confidence,
      }
    : record;

  const rule = build_rule_from_form({
    name: payload.name,
    target_folder: payload.target_folder,
    priority: payload.priority,
    use_source_site: payload.use_source_site,
    use_download_site: payload.use_download_site,
    use_extension: payload.use_extension,
    use_filename: payload.use_filename,
    record: record_for_rule,
  });

  const matcher_keys = Object.values(rule.matchers).filter((value) => value?.length);
  if (!matcher_keys.length) {
    return { ok: false, error: t("errorMatchersRequired") };
  }

  const rules = await get_rules();
  rules.push(rule);
  await save_rules(rules);

  // The rule is stored, so a later failure must not ask for a retry that adds it again.
  try {
    await init_download_cache();
    if (candidate) {
      await update_download_attribution(
        payload.download_id,
        candidate.site,
        candidate.page_url,
        candidate.page_title,
        candidate.method,
        candidate.confidence
      );
      await mark_attribution_inquiry_dismissed(payload.download_id);
    }

    await mark_download_classified(
      payload.download_id,
      rule.name,
      sanitize_folder(rule.target_folder),
      rule.id
    );
    await dismiss_unclassified_prompt(payload.download_id);
  } catch (error) {
    console.error("rule saved, but the download record was not updated", error);
  }

  return { ok: true };
}

export async function confirm_attribution_only(
  download_id: number,
  selected_attribution_id?: string
): Promise<{ ok: boolean; error?: string; keep_open?: boolean }> {
  const record = await get_download_record(download_id);
  if (!record) {
    return { ok: false, error: t("errorDownloadNotFound") };
  }

  const result = await save_selected_attribution(download_id, selected_attribution_id);
  if (!result.ok) {
    return result;
  }

  await mark_attribution_inquiry_dismissed(download_id);

  if (record.is_unclassified && !record.rule_prompt_dismissed) {
    return { ok: true, keep_open: true };
  }

  await close_classify_window(download_id);
  return { ok: true };
}
