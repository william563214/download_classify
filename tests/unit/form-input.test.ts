import { describe, expect, it } from "vitest";
import {
  is_folder_allowed,
  normalize_extension_input,
  normalize_host_input,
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
  ])("%s -> %s", (input, expected) => {
    expect(normalize_host_input(input)).toBe(expected);
  });

  it("keeps patterns that already work", () => {
    for (const pattern of ["*", "fantia.*", "*fantia.jp", "*.google.*", "fan*.jp", "jp", ""]) {
      expect(normalize_host_input(pattern)).toBe(pattern);
    }
  });

  it("keeps text that is not a host so the user can still see and fix it", () => {
    expect(normalize_host_input("not a host")).toBe("not a host");
  });
});

describe("normalize_extension_input", () => {
  it.each([
    [".zip", "zip"],
    [" .PDF ", "pdf"],
    ["zip", "zip"],
    [".", ""],
  ])("%s -> %s", (input, expected) => {
    expect(normalize_extension_input(input)).toBe(expected);
  });
});

describe("is_folder_allowed", () => {
  it.each(["C:\\Downloads", "d:/x", "D:", " C:/x", "../x", "..\\x", "..", "a/../../x"])(
    "rejects %s",
    (folder) => expect(is_folder_allowed(folder)).toBe(false)
  );
  it.each(["Sites/Fantia", "/Sites/", "", "..hidden", "a..b/c", "Works 2:1"])(
    "accepts %s",
    (folder) => expect(is_folder_allowed(folder)).toBe(true)
  );
});
