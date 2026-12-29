import type { RenameOptions } from "./types";
import { extract_basename } from "./matcher";

// Mirrors what Chromium rejects in a suggested path; one bad part makes it ignore
// the whole suggestion and save to the download root.
const illegal_characters = /[<>:"|?*\p{Cc}\p{Cf}\p{Noncharacter_Code_Point}]/gu;

function replace_illegal(value: string): string {
  return value.replace(illegal_characters, "_");
}

function sanitize_segment(segment: string): string {
  return replace_illegal(segment)
    .replace(/^[\s.~]+|[\s.~]+$/g, "")
    .replace(/^(con|prn|aux|nul|com[1-9]|lpt[1-9]|clock\$)(?=\.|$)/i, "$1_")
    .replace(/^(conin\$|conout\$)$/i, "$1_")
    .replace(/(^desktop\.ini|^thumbs\.db|\.(local|lnk|scf|url|\{[^.]*\}))$/i, "$1_");
}

/** The folder the browser will really use for a configured target folder. */
export function sanitize_folder(folder: string): string {
  return folder.split(/[/\\]/).map(sanitize_segment).filter(Boolean).join("/");
}

/** Paths that point outside the download folder; forms should reject these with a message. */
export function is_unsafe_folder(folder: string): boolean {
  return (
    /^\s*[a-z]:/i.test(folder) ||
    folder.split(/[/\\]/).some((segment) => segment.trim() === "..")
  );
}

export function apply_rename(
  basename: string,
  attributed_site: string,
  rename: RenameOptions
): string {
  if (!rename.add_source_domain || !attributed_site) {
    return basename;
  }

  const domain = replace_illegal(attributed_site);
  if (!domain) {
    return basename;
  }

  const dot_index = basename.lastIndexOf(".");
  const has_extension = dot_index > 0;
  const name_part = has_extension ? basename.slice(0, dot_index) : basename;
  const extension_part = has_extension ? basename.slice(dot_index) : "";

  if (rename.domain_position === "suffix") {
    return `${name_part}${rename.separator}${domain}${extension_part}`;
  }

  return `${domain}${rename.separator}${name_part}${extension_part}`;
}

export function build_classified_path(
  target_folder: string,
  original_filename: string,
  attributed_site: string,
  rename: RenameOptions
): string {
  const basename = extract_basename(original_filename);
  const renamed = apply_rename(basename, attributed_site, rename);
  // a slash in the separator makes one folder per site, so clean each part
  let safe_name = sanitize_folder(renamed) || renamed;
  if (/\.(local|lnk|scf|url)$/i.test(basename)) {
    // The browser refuses these and saves the file under its own name in the download
    // root. That beats a changed extension, which no program would open.
    safe_name = safe_name.replace(/_$/, "");
  }
  const folder = sanitize_folder(target_folder);
  return folder ? `${folder}/${safe_name}` : safe_name;
}
