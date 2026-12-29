import { describe, expect, it } from "vitest";
import {
  is_extension_usable,
  is_folder_allowed,
  is_host_usable,
  normalize_extension_input,
  normalize_host_input,
  normalize_plain_host_input,
} from "../../src/shared/form-input";

describe("normalize_host_input", () => {
  it.each([
    ["fantia.jp", "fantia.jp"],
    [" Fantia.JP ", "fantia.jp"],
    ["https://fantia.jp/", "fantia.jp"],
    ["https://fantia.jp/posts/1?a=b#c", "fantia.jp"],
    ["fantia.jp/", "fantia.jp"],
    ["nas:5000", "nas"],
    ["http://nas:5000/files", "nas"],
    ["例え.jp", "xn--r8jz45g.jp"],
    ["*.google.com", "*.google.com"],
    ["https://*.例え.jp:8080/", "*.xn--r8jz45g.jp"],
    ["[::1]:8080", "[::1]"],
    [".fantia.jp", "fantia.jp"],
    ["https://https://fantia.jp/", "fantia.jp"],
    ["https:/fantia.jp/", "fantia.jp"],
    ["https//fantia.jp/", "fantia.jp"],
    ["https:///fantia.jp/", "fantia.jp"],
    ["//fantia.jp/x", "fantia.jp"],
    ["fantia.jp.", "fantia.jp"],
    ["https://fantia.jp.:8080/", "fantia.jp"],
    ["fantia.jp:/x", "fantia.jp"],
    ["fantia.jp。", "fantia.jp"],
    ["fantia.jp．", "fantia.jp"],
    ["fantia.jp。/x", "fantia.jp"],
    ["*.fantia.jp。", "*.fantia.jp"],
    ["fantia.jp..", "fantia.jp"],
    ["*://*.fantia.jp/*", "*.fantia.jp"],
    ["*://fantia.jp/*", "fantia.jp"],
    ["192.168.1.10:8080", "192.168.1.10"],
    ["192.168.1:80", "192.168.1"],
  ])("%s -> %s", (input, expected) => {
    expect(normalize_host_input(input)).toBe(expected);
  });

  it("keeps patterns that already work", () => {
    for (const pattern of ["*", "fantia.*", "*fantia.jp", "*.google.*", "fan*.jp", "jp", "192.168.1", "168.1.10", "*.168.1.10", ""]) {
      expect(normalize_host_input(pattern)).toBe(pattern);
    }
  });

  it("keeps text that is not a host so the user can still see and fix it", () => {
    for (const text of ["Not a host", "fantia.jp, fanbox.cc", "*.", "https://"]) {
      expect(normalize_host_input(text)).toBe(text);
      expect(is_host_usable(text)).toBe(false);
    }
    for (const text of ["", "http", "https", "//fantia.jp/x", "https://fantia.jp"]) {
      expect(is_host_usable(text)).toBe(false);
    }
    for (const text of ["fantia.jp,fanbox.cc", "https;//fantia.jp", "fantia.jp;", "."]) {
      expect(is_host_usable(normalize_host_input(text))).toBe(false);
    }
  });

  it("accepts hosts and patterns that can match", () => {
    for (const host of ["fantia.jp", "*.fantia.jp", "fantia.*", "nas", "192.168.1", "[::1]"]) {
      expect(is_host_usable(host)).toBe(true);
    }
  });

  it("drops the wildcard for lists that already cover subdomains", () => {
    expect(normalize_plain_host_input("https://*.example.com/")).toBe("example.com");
  });
});

describe("normalize_extension_input", () => {
  it.each([
    [".zip", "zip"],
    [" .PDF ", "pdf"],
    ["zip", "zip"],
    ["*.zip", "zip"],
    [".tar.gz", "gz"],
    [".", ""],
  ])("%s -> %s", (input, expected) => {
    expect(normalize_extension_input(input)).toBe(expected);
  });

  it("recognizes text that is not one extension", () => {
    expect(is_extension_usable("zip")).toBe(true);
    for (const text of ["", "zip, rar", "zip rar", "*"]) {
      expect(is_extension_usable(text)).toBe(false);
    }
  });
});

describe("is_folder_allowed", () => {
  it.each(["C:\\Downloads", "d:/x", "D:", " C:/x", "../x", "..\\x", "..", "a/../../x", "/C:/x", "\\\\C:\\x", " / D:"])(
    "rejects %s",
    (folder) => expect(is_folder_allowed(folder)).toBe(false)
  );
  it.each(["Sites/Fantia", "/Sites/", "", "..hidden", "a..b/c", "Works 2:1"])(
    "accepts %s",
    (folder) => expect(is_folder_allowed(folder)).toBe(true)
  );
});
