import {
  get_extension_rules,
  get_rules,
  get_settings,
  get_site_rules,
  save_extension_rules,
  save_rules,
  save_settings,
  save_site_rules,
} from "../shared/storage";
import { storage_keys } from "../shared/constants";
import {
  is_extension_usable,
  is_folder_allowed,
  is_host_usable,
  normalize_extension_input,
  normalize_host_input,
  normalize_plain_host_input,
} from "../shared/form-input";
import { apply_document_i18n, t } from "../shared/i18n";
import type {
  AppSettings,
  ClassificationRule,
  ExtensionRule,
  ImportStats,
  SiteClassificationRule,
  SiteMatchTarget,
} from "../shared/types";

let current_rules: ClassificationRule[] = [];
let current_site_rules: SiteClassificationRule[] = [];
let current_extension_rules: ExtensionRule[] = [];

type FormSettings = Pick<AppSettings, "rename" | "attribution" | "unclassified_prompt">;

/** What storage holds, to tell which sections were edited in this tab. */
let stored_rules: ClassificationRule[] = [];
let stored_site_rules: SiteClassificationRule[] = [];
let stored_extension_rules: ExtensionRule[] = [];
let stored_settings: FormSettings | null = null;

/** Imported entries are accepted as they are, like stored ones. */
let imported_rules: ClassificationRule[] = [];
let imported_site_rules: SiteClassificationRule[] = [];
let imported_extension_rules: ExtensionRule[] = [];

function generate_id(): string {
  return `rule_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function parse_lines(value: string): string[] {
  return value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

/**
 * Normalize only what the user typed. Rewriting a stored entry that never matched could
 * bring it to life and override the rule that handles the site now.
 */
function normalize_new(
  items: string[],
  existing: string[] | undefined,
  normalize: (item: string) => string
): string[] {
  const kept = new Set((existing ?? []).map((item) => item.trim()));
  return items.map((item) => (kept.has(item) ? item : normalize(item)));
}

function join_lines(values: string[] | undefined): string {
  return (values ?? []).join("\n");
}

function render_site_rules(): void {
  const container = document.getElementById("site-rules-container");
  if (!container) {
    return;
  }

  container.innerHTML = current_site_rules
    .map(
      (rule, index) => `
      <div class="rule-card site-rule-card" data-site-index="${index}">
        <label>${escape_html(t("optionsLabelDisplayName"))} <input type="text" class="site-name" value="${escape_attr(rule.name)}" /></label>
        <label>${escape_html(t("optionsLabelHost"))} <input type="text" class="site-host" placeholder="${escape_attr(t("optionsHostPlaceholder"))}" value="${escape_attr(rule.host)}" /></label>
        <label>${escape_html(t("optionsLabelMatchTarget"))}
          <select class="site-match-target">
            <option value="source" ${rule.match_target === "source" ? "selected" : ""}>${escape_html(t("matchRoleSource"))}</option>
            <option value="download" ${rule.match_target === "download" ? "selected" : ""}>${escape_html(t("matchRoleDownload"))}</option>
            <option value="either" ${rule.match_target === "either" ? "selected" : ""}>${escape_html(t("matchRoleEither"))}</option>
          </select>
        </label>
        <label>${escape_html(t("optionsLabelTargetFolder"))} <input type="text" class="site-folder" value="${escape_attr(rule.target_folder)}" /></label>
        <label>${escape_html(t("optionsLabelPriority"))} <input type="number" class="site-priority" value="${rule.priority}" /></label>
        <label><input type="checkbox" class="site-enabled" ${rule.enabled ? "checked" : ""} /> ${escape_html(t("optionsLabelEnabled"))}</label>
        <div class="rule-actions">
          <button type="button" class="delete-site-rule">${escape_html(t("optionsDelete"))}</button>
        </div>
      </div>`
    )
    .join("");

  container.querySelectorAll(".delete-site-rule").forEach((button) => {
    button.addEventListener("click", () => {
      const card = button.closest(".site-rule-card");
      const index = Number(card?.getAttribute("data-site-index"));
      collect_all_from_dom();
      current_site_rules.splice(index, 1);
      render_site_rules();
    });
  });
}

function render_rules(): void {
  const container = document.getElementById("rules-container");
  if (!container) {
    return;
  }

  container.innerHTML = current_rules
    .map(
      (rule, index) => `
      <div class="rule-card" data-index="${index}">
        <label>${escape_html(t("optionsLabelName"))} <input type="text" class="rule-name" value="${escape_attr(rule.name)}" /></label>
        <label>${escape_html(t("optionsLabelTargetFolder"))} <input type="text" class="rule-folder" value="${escape_attr(rule.target_folder)}" /></label>
        <label>${escape_html(t("optionsLabelPriority"))} <input type="number" class="rule-priority" value="${rule.priority}" /></label>
        <label><input type="checkbox" class="rule-enabled" ${rule.enabled ? "checked" : ""} /> ${escape_html(t("optionsLabelEnabled"))}</label>
        <label>${escape_html(t("optionsLabelSourceSites"))}<textarea class="rule-source-site" rows="2">${escape_html(join_lines(rule.matchers.source_site))}</textarea></label>
        <label>${escape_html(t("optionsLabelSourcePages"))}<textarea class="rule-source-page" rows="2">${escape_html(join_lines(rule.matchers.source_page))}</textarea></label>
        <label>${escape_html(t("optionsLabelDownloadSites"))}<textarea class="rule-site" rows="2">${escape_html(join_lines(rule.matchers.site))}</textarea></label>
        <label>${escape_html(t("optionsLabelFilenames"))}<textarea class="rule-filename" rows="2">${escape_html(join_lines(rule.matchers.filename))}</textarea></label>
        <label>${escape_html(t("optionsLabelExtensions"))}<input type="text" class="rule-extension" value="${escape_attr((rule.matchers.extension ?? []).join(","))}" /></label>
        <div class="rule-actions">
          <button type="button" class="delete-rule">${escape_html(t("optionsDelete"))}</button>
        </div>
      </div>`
    )
    .join("");

  container.querySelectorAll(".delete-rule").forEach((button) => {
    button.addEventListener("click", () => {
      const card = button.closest(".rule-card");
      const index = Number(card?.getAttribute("data-index"));
      collect_all_from_dom();
      current_rules.splice(index, 1);
      render_rules();
    });
  });
}

function render_extension_rules(): void {
  const container = document.getElementById("extension-rules-container");
  if (!container) {
    return;
  }

  container.innerHTML = current_extension_rules
    .map(
      (rule, index) => `
      <div class="rule-card" data-ext-index="${index}">
        <label>${escape_html(t("optionsLabelType"))} <input type="text" class="ext-name" value="${escape_attr(rule.name)}" /></label>
        <label>${escape_html(t("optionsLabelExtension"))} <input type="text" class="ext-extension" value="${escape_attr(rule.extension)}" /></label>
        <label>${escape_html(t("optionsLabelTargetFolder"))} <input type="text" class="ext-folder" value="${escape_attr(rule.target_folder)}" /></label>
        <div class="rule-actions">
          <button type="button" class="delete-ext-rule">${escape_html(t("optionsDelete"))}</button>
        </div>
      </div>`
    )
    .join("");

  container.querySelectorAll(".delete-ext-rule").forEach((button) => {
    button.addEventListener("click", () => {
      const card = button.closest(".rule-card");
      const index = Number(card?.getAttribute("data-ext-index"));
      collect_all_from_dom();
      current_extension_rules.splice(index, 1);
      render_extension_rules();
    });
  });
}

function collect_site_rules_from_dom(): SiteClassificationRule[] {
  const cards = document.querySelectorAll("#site-rules-container .site-rule-card");
  return Array.from(cards).map((card, index) => {
    const existing = current_site_rules[index];
    const host = card.querySelector<HTMLInputElement>(".site-host")?.value ?? "";
    return {
      id: existing?.id ?? generate_id(),
      name: card.querySelector<HTMLInputElement>(".site-name")?.value ?? "",
      host: host === existing?.host ? host : normalize_host_input(host),
      target_folder: card.querySelector<HTMLInputElement>(".site-folder")?.value ?? "Others",
      match_target:
        (card.querySelector<HTMLSelectElement>(".site-match-target")?.value as SiteMatchTarget) ??
        "either",
      priority: Number(card.querySelector<HTMLInputElement>(".site-priority")?.value ?? 30),
      enabled: card.querySelector<HTMLInputElement>(".site-enabled")?.checked ?? true,
    };
  });
}

function collect_rules_from_dom(): ClassificationRule[] {
  const cards = document.querySelectorAll("#rules-container .rule-card");
  return Array.from(cards).map((card, index) => {
    const existing = current_rules[index];
    const extensions = (card.querySelector<HTMLInputElement>(".rule-extension")?.value ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);

    return {
      id: existing?.id ?? generate_id(),
      name: card.querySelector<HTMLInputElement>(".rule-name")?.value ?? "",
      target_folder: card.querySelector<HTMLInputElement>(".rule-folder")?.value ?? "Others",
      priority: Number(card.querySelector<HTMLInputElement>(".rule-priority")?.value ?? 100),
      enabled: card.querySelector<HTMLInputElement>(".rule-enabled")?.checked ?? true,
      matchers: {
        source_site: normalize_new(
          parse_lines(card.querySelector<HTMLTextAreaElement>(".rule-source-site")?.value ?? ""),
          existing?.matchers.source_site,
          normalize_host_input
        ),
        source_page: parse_lines(card.querySelector<HTMLTextAreaElement>(".rule-source-page")?.value ?? ""),
        site: parse_lines(card.querySelector<HTMLTextAreaElement>(".rule-site")?.value ?? ""),
        filename: parse_lines(card.querySelector<HTMLTextAreaElement>(".rule-filename")?.value ?? ""),
        extension: normalize_new(
          extensions,
          existing?.matchers.extension,
          normalize_extension_input
        ),
      },
    };
  });
}

function collect_extension_rules_from_dom(): ExtensionRule[] {
  const cards = document.querySelectorAll("#extension-rules-container .rule-card");
  return Array.from(cards).map((card, index) => {
    const extension = card.querySelector<HTMLInputElement>(".ext-extension")?.value ?? "";
    return {
      name: card.querySelector<HTMLInputElement>(".ext-name")?.value ?? "",
      extension:
        extension === current_extension_rules[index]?.extension
          ? extension
          : normalize_extension_input(extension),
      target_folder: card.querySelector<HTMLInputElement>(".ext-folder")?.value ?? "Others",
    };
  });
}

/** Unsaved edits live only in the DOM; read them back before anything re-renders the cards. */
function collect_all_from_dom(): void {
  current_rules = collect_rules_from_dom();
  current_site_rules = collect_site_rules_from_dom();
  current_extension_rules = collect_extension_rules_from_dom();
}

function render_all_rules(): void {
  render_site_rules();
  render_rules();
  render_extension_rules();
}

/** Ignores key order and empty lists, which differ between writers of the same rule. */
function same_content(a: unknown, b: unknown): boolean {
  const stable = (value: unknown): string | undefined =>
    JSON.stringify(value, (_key, item) => {
      if (Array.isArray(item)) {
        return item.length ? item : undefined;
      }
      return item && typeof item === "object"
        ? Object.fromEntries(Object.entries(item).sort(([x], [y]) => (x < y ? -1 : 1)))
        : item;
    });
  return stable(a) === stable(b);
}

/** Apply only what changed in storage, so unsaved edits and deletions here are kept. */
function merge_stored_change<T extends { id: string }>(current: T[], before: T[], after: T[]): T[] {
  const before_by_id = new Map(before.map((rule) => [rule.id, rule]));
  const after_ids = new Set(after.map((rule) => rule.id));

  const merged = current.filter((rule) => !before_by_id.has(rule.id) || after_ids.has(rule.id));
  for (const rule of after) {
    if (same_content(before_by_id.get(rule.id), rule)) {
      continue;
    }
    const index = merged.findIndex((item) => item.id === rule.id);
    if (index >= 0) {
      merged[index] = rule;
    } else {
      merged.push(rule);
    }
  }
  return merged;
}

function follow_stored_rules<T extends { id: string }>(current: T[], before: T[], after: T[]): T[] {
  // this page's own save also lands here and has nothing to merge
  if (same_content(current, after)) {
    return current;
  }
  return same_content(current, before) ? after : merge_stored_change(current, before, after);
}

function apply_stored_changes(changes: Record<string, chrome.storage.StorageChange>): void {
  collect_all_from_dom();

  const rules_change = changes[storage_keys.rules];
  if (rules_change) {
    const after = (rules_change.newValue as ClassificationRule[] | undefined) ?? [];
    current_rules = follow_stored_rules(current_rules, stored_rules, after);
    stored_rules = after;
    render_rules();
  }

  const site_rules_change = changes[storage_keys.site_rules];
  if (site_rules_change) {
    const after = (site_rules_change.newValue as SiteClassificationRule[] | undefined) ?? [];
    current_site_rules = follow_stored_rules(current_site_rules, stored_site_rules, after);
    stored_site_rules = after;
    render_site_rules();
  }

  // these sections have no ids to merge by: follow storage until they are edited here
  const extension_rules_change = changes[storage_keys.extension_rules];
  if (extension_rules_change) {
    const after = (extension_rules_change.newValue as ExtensionRule[] | undefined) ?? [];
    if (same_content(current_extension_rules, stored_extension_rules)) {
      current_extension_rules = after;
      render_extension_rules();
    }
    stored_extension_rules = after;
  }

  if (changes[storage_keys.settings]) {
    void get_settings().then((settings) => {
      if (same_content(read_settings_form(), stored_settings)) {
        fill_settings_form(settings);
      }
    });
  }
}

function escape_html(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escape_attr(value: string): string {
  return escape_html(value).replace(/"/g, "&quot;");
}

function read_settings_form(): FormSettings {
  const known_hosts = (document.getElementById("known-hosts") as HTMLTextAreaElement).value;
  const inquiry_sites = (document.getElementById("inquiry-sites") as HTMLTextAreaElement).value;
  return {
    rename: {
      add_source_domain: (document.getElementById("rename-enabled") as HTMLInputElement).checked,
      domain_position: (document.getElementById("domain-position") as HTMLSelectElement).value as AppSettings["rename"]["domain_position"],
      separator: (document.getElementById("separator") as HTMLInputElement).value || "_",
    },
    attribution: {
      pending_ttl_minutes: Number((document.getElementById("pending-ttl") as HTMLInputElement).value) || 10,
      known_file_hosts: normalize_new(
        parse_lines(known_hosts),
        stored_settings?.attribution.known_file_hosts,
        normalize_plain_host_input
      ),
      inquiry_enabled: (document.getElementById("inquiry-enabled") as HTMLInputElement).checked,
      inquiry_sites: normalize_new(
        parse_lines(inquiry_sites),
        stored_settings?.attribution.inquiry_sites,
        normalize_plain_host_input
      ),
    },
    unclassified_prompt: {
      enabled: (document.getElementById("unclassified-prompt-enabled") as HTMLInputElement).checked,
    },
  };
}

function fill_settings_form(settings: FormSettings): void {
  const { rename, attribution, unclassified_prompt } = settings;
  (document.getElementById("rename-enabled") as HTMLInputElement).checked = rename.add_source_domain;
  (document.getElementById("domain-position") as HTMLSelectElement).value = rename.domain_position;
  (document.getElementById("separator") as HTMLInputElement).value = rename.separator;
  (document.getElementById("pending-ttl") as HTMLInputElement).value = String(
    attribution.pending_ttl_minutes
  );
  (document.getElementById("known-hosts") as HTMLTextAreaElement).value = join_lines(
    attribution.known_file_hosts
  );
  (document.getElementById("inquiry-enabled") as HTMLInputElement).checked =
    attribution.inquiry_enabled;
  (document.getElementById("inquiry-sites") as HTMLTextAreaElement).value = join_lines(
    attribution.inquiry_sites
  );
  (document.getElementById("unclassified-prompt-enabled") as HTMLInputElement).checked =
    unclassified_prompt.enabled;

  // read back, so a value the form shows differently does not count as an edit
  stored_settings = settings;
  stored_settings = read_settings_form();
}

async function load_settings_ui(): Promise<void> {
  apply_document_i18n();
  const settings = await get_settings();
  stored_rules = await get_rules();
  stored_site_rules = await get_site_rules();
  stored_extension_rules = await get_extension_rules();
  current_rules = [...stored_rules];
  current_site_rules = [...stored_site_rules];
  current_extension_rules = [...stored_extension_rules];

  fill_settings_form(settings);
  render_all_rules();

  // disabled in the HTML: saving a page that never loaded would erase every rule
  document.querySelectorAll<HTMLInputElement>("[data-needs-load]").forEach((control) => {
    control.disabled = false;
  });
}

function show_save_status(message: string, ok: boolean): void {
  const status = document.getElementById("save-status");
  if (!status) {
    return;
  }
  status.textContent = message;
  status.classList.toggle("error", !ok);
  if (ok) {
    setTimeout(() => {
      // a later error must stay visible
      if (!status.classList.contains("error")) {
        status.textContent = "";
      }
    }, 2000);
  }
}

/** Message for the first new entry that could never work; stored and imported ones are left alone. */
function find_input_error(settings: FormSettings): string | null {
  const hosts_of = (
    rules: ClassificationRule[],
    site_rules: SiteClassificationRule[],
    form: FormSettings | null
  ): string[] => [
    ...site_rules.map((rule) => rule.host),
    ...rules.flatMap((rule) => rule.matchers.source_site ?? []),
    ...(form?.attribution.known_file_hosts ?? []),
    ...(form?.attribution.inquiry_sites ?? []),
  ];
  const extensions_of = (
    rules: ClassificationRule[],
    extension_rules: ExtensionRule[]
  ): string[] => [
    ...rules.flatMap((rule) => rule.matchers.extension ?? []),
    ...extension_rules.map((rule) => rule.extension),
  ];

  const known_rules = [...stored_rules, ...imported_rules];
  const known_site_rules = [...stored_site_rules, ...imported_site_rules];
  const known_extension_rules = [...stored_extension_rules, ...imported_extension_rules];

  const known_hosts = hosts_of(known_rules, known_site_rules, stored_settings);
  const bad_host = hosts_of(current_rules, current_site_rules, settings).find(
    (host) => !known_hosts.includes(host) && !is_host_usable(host)
  );
  if (bad_host !== undefined) {
    return bad_host ? t("errorHostInvalid", bad_host) : t("errorHostRequired");
  }

  const known_extensions = extensions_of(known_rules, known_extension_rules);
  const bad_extension = extensions_of(current_rules, current_extension_rules).find(
    (extension) => !known_extensions.includes(extension) && !is_extension_usable(extension)
  );
  if (bad_extension !== undefined) {
    return t("errorExtensionInvalid", bad_extension);
  }

  const known_folders = [...known_rules, ...known_site_rules, ...known_extension_rules].map(
    (rule) => rule.target_folder
  );
  const bad_folder = [...current_rules, ...current_site_rules, ...current_extension_rules].find(
    (rule) => !known_folders.includes(rule.target_folder) && !is_folder_allowed(rule.target_folder)
  );
  return bad_folder ? t("errorFolderInvalid", bad_folder.target_folder) : null;
}

async function save_all_settings(): Promise<void> {
  collect_all_from_dom();
  const settings = read_settings_form();
  const input_error = find_input_error(settings);
  if (input_error) {
    show_save_status(input_error, false);
    return;
  }

  // show the user the normalized form that is saved
  render_all_rules();
  (document.getElementById("known-hosts") as HTMLTextAreaElement).value = join_lines(
    settings.attribution.known_file_hosts
  );
  (document.getElementById("inquiry-sites") as HTMLTextAreaElement).value = join_lines(
    settings.attribution.inquiry_sites
  );

  try {
    // write only what was edited here; another tab may have saved the other sections
    if (!same_content(settings, stored_settings)) {
      await save_settings({ ...(await get_settings()), ...settings });
      stored_settings = settings;
    }
    if (!same_content(current_rules, stored_rules)) {
      await save_rules(current_rules);
    }
    if (!same_content(current_site_rules, stored_site_rules)) {
      await save_site_rules(current_site_rules);
    }
    if (!same_content(current_extension_rules, stored_extension_rules)) {
      await save_extension_rules(current_extension_rules);
    }
  } finally {
    // part of the save may have been stored even if a later write failed
    chrome.runtime.sendMessage({ type: "REFRESH_CACHE" });
  }

  show_save_status(t("optionsSaved"), true);
}

async function run_import(force: boolean): Promise<void> {
  const status = document.getElementById("import-status");
  const result = (await chrome.runtime.sendMessage({
    type: "IMPORT_HISTORY",
    force,
  })) as ImportStats;

  if (status) {
    status.textContent = t("optionsImportStats", [
      String(result.imported),
      String(result.skipped),
      String(result.total),
    ]);
  }
}

function export_rules_json(): void {
  const payload = {
    rules: collect_rules_from_dom(),
    site_rules: collect_site_rules_from_dom(),
    extension_rules: collect_extension_rules_from_dom(),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "download-classify-rules.json";
  anchor.click();
  URL.revokeObjectURL(url);
}

async function import_rules_json(file: File): Promise<void> {
  const text = await file.text();
  const payload = JSON.parse(text) as {
    rules?: ClassificationRule[];
    site_rules?: SiteClassificationRule[];
    extension_rules?: ExtensionRule[];
  };

  collect_all_from_dom();
  if (payload.rules) {
    current_rules = payload.rules;
    imported_rules = payload.rules;
  }
  if (payload.site_rules) {
    current_site_rules = payload.site_rules;
    imported_site_rules = payload.site_rules;
  }
  if (payload.extension_rules) {
    current_extension_rules = payload.extension_rules;
    imported_extension_rules = payload.extension_rules;
  }

  render_all_rules();
}

document.getElementById("add-site-rule")?.addEventListener("click", () => {
  collect_all_from_dom();
  current_site_rules.push({
    id: generate_id(),
    name: t("optionsDefaultSiteName"),
    host: "",
    target_folder: "Sites",
    match_target: "either",
    priority: 30,
    enabled: true,
  });
  render_site_rules();
});

document.getElementById("add-rule")?.addEventListener("click", () => {
  collect_all_from_dom();
  current_rules.push({
    id: generate_id(),
    name: t("optionsDefaultRuleName"),
    target_folder: "Others",
    priority: 100,
    enabled: true,
    matchers: {},
  });
  render_rules();
});

document.getElementById("add-extension-rule")?.addEventListener("click", () => {
  collect_all_from_dom();
  current_extension_rules.push({
    name: t("optionsDefaultExtName"),
    extension: "txt",
    target_folder: "Others",
  });
  render_extension_rules();
});

document.getElementById("save-settings")?.addEventListener("click", () => {
  save_all_settings().catch((error) => {
    console.error("saving settings failed", error);
    show_save_status(t("errorSaveFailed"), false);
  });
});

document.getElementById("import-history")?.addEventListener("click", () => {
  void run_import(false);
});

document.getElementById("force-import-history")?.addEventListener("click", () => {
  void run_import(true);
});

document.getElementById("export-rules")?.addEventListener("click", () => {
  export_rules_json();
});

document.getElementById("import-rules-file")?.addEventListener("change", (event) => {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) {
    void import_rules_json(file);
  }
});

const loaded = load_settings_ui().then(
  () => true,
  (error) => {
    console.error("loading settings failed", error);
    show_save_status(t("optionsLoadFailed"), false);
    return false;
  }
);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local") {
    // before the first render there are no cards to collect
    void loaded.then((ok) => {
      if (ok) {
        apply_stored_changes(changes);
      }
    });
  }
});
