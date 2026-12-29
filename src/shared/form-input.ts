import { extract_hostname } from "./matcher";

/**
 * Reduce pasted URLs, ports and Unicode domains to the hostname form downloads are matched by.
 * Text without a usable host is returned as typed, so the user can still see and fix it.
 */
export function normalize_host_input(input: string): string {
  const typed = input.trim();
  const authority = typed
    .toLowerCase()
    // Schemes, also repeated or mistyped (https:/, https//), and the wildcard scheme of
    // a match pattern: *://*.example.com/*
    .replace(/^(?:[a-z*][a-z0-9+.*-]*:\/\/|(?:https?|\*):?\/+|\/+)+/, "")
    .replace(/[/?#].*$/, "")
    .replace(/^\.+/, "")
    // a trailing dot, but not the one of a bare "*."
    .replace(/([^*])\.(:\d+)?$/, "$1$2");
  const wildcard = authority.startsWith("*.") ? "*." : "";
  const host = authority.slice(wildcard.length);
  const without_port = host.replace(/:\d+$/, "");

  if (/[\s,]/.test(host)) {
    return typed;
  }
  // the URL parser rejects or escapes wildcards, and expands 192.168.1 to 192.168.0.1
  const is_partial_ip =
    /^[\d.]+$/.test(without_port) && without_port.split(".").filter(Boolean).length !== 4;
  if (host.includes("*") || is_partial_ip) {
    return wildcard + without_port;
  }

  // the parser turns a full-width stop into a dot
  const hostname = extract_hostname(`http://${host}`).replace(/\.+$/, "");
  // Chromium escapes characters that cannot be in a host instead of rejecting them
  return hostname && !hostname.includes("%") ? wildcard + hostname : typed;
}

/** For lists that match a domain and its subdomains by plain text, where "*." never matches. */
export function normalize_plain_host_input(input: string): string {
  return normalize_host_input(input).replace(/^\*\./, "");
}

export function is_host_usable(host: string): boolean {
  // a bare scheme is what remains of a mistyped URL
  if (/[\s,;/]|\.$/.test(host) || ["*.", "http", "https"].includes(host)) {
    return false;
  }
  const hostname = extract_hostname(`http://${host}`);
  return host.includes("*") || (hostname !== "" && !hostname.includes("%"));
}

/** Downloads are matched by the text after the last dot, so ".tar.gz" becomes "gz". */
export function normalize_extension_input(input: string): string {
  const value = input.trim().toLowerCase();
  return value.slice(value.lastIndexOf(".") + 1);
}

export function is_extension_usable(extension: string): boolean {
  return extension !== "" && !/[\s,*/\\]/.test(extension);
}

/** The browser only accepts folders inside the download folder. */
export function is_folder_allowed(folder: string): boolean {
  const value = folder.replace(/^[\s\\/]+/, "");
  return !/^[a-z]:/i.test(value) && !value.split(/[/\\]/).some((part) => part.trim() === "..");
}
