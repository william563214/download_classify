/** Reduce pasted URLs, ports and Unicode domains to the hostname form downloads are matched by. */
export function normalize_host_input(input: string): string {
  const value = input.trim().toLowerCase();
  const authority = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, "").replace(/[/?#].*$/, "");
  const wildcard = authority.startsWith("*.") ? "*." : "";
  const host = authority.slice(wildcard.length);

  if (host.includes("*")) {
    return wildcard + host.replace(/:\d+$/, "");
  }

  try {
    return wildcard + new URL(`http://${host}`).hostname;
  } catch {
    return value;
  }
}

export function normalize_extension_input(input: string): string {
  return input.trim().toLowerCase().replace(/^\.+/, "");
}

/** The browser only accepts folders inside the download folder. */
export function is_folder_allowed(folder: string): boolean {
  const value = folder.trim();
  return !/^[a-z]:/i.test(value) && !value.split(/[/\\]/).some((part) => part.trim() === "..");
}
