import type { RenameOptions } from "./types";
import { extract_basename } from "./matcher";

// Mirrors what Chromium rejects in a suggested path; one bad part makes it ignore
// the whole suggestion and save to the download root.
const illegal_characters = /[<>:"/\\|?*\p{Cc}\p{Cf}\p{Noncharacter_Code_Point}]/gu;

function replace_illegal(value: string): string {
  return value.replace(illegal_characters, "_");
}

function sanitize_segment(segment: string): string {
  return replace_illegal(segment)
    .replace(/^[\s.~]+|[\s.~]+$/g, "")
    .replace(/^(con|prn|aux|nul|com[1-9]|lpt[1-9]|clock\$|conin\$|conout\$)(?=\.|$)/i, "$1_")
    .replace(/(^desktop\.ini|^thumbs\.db|\.(local|lnk|scf|url|\{.*\}))$/i, "$1_");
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
  const separator = replace_illegal(rename.separator);
  if (!domain) {
    return basename;
  }

  const dot_index = basename.lastIndexOf(".");
  const has_extension = dot_index > 0;
  const name_part = has_extension ? basename.slice(0, dot_index) : basename;
  const extension_part = has_extension ? basename.slice(dot_index) : "";

  if (rename.domain_position === "suffix") {
    return `${name_part}${separator}${domain}${extension_part}`;
  }

  return `${domain}${separator}${name_part}${extension_part}`;
}

export function build_classified_path(
  target_folder: string,
  original_filename: string,
  attributed_site: string,
  rename: RenameOptions
): string {
  const basename = extract_basename(original_filename);
  const renamed = apply_rename(basename, attributed_site, rename);
  const safe_name = sanitize_segment(renamed) || renamed;
  const folder = sanitize_folder(target_folder);
  return folder ? `${folder}/${safe_name}` : safe_name;
}
