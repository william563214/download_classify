import { describe, expect, it } from "vitest";
import {
  apply_rename,
  build_classified_path,
  is_unsafe_folder,
  sanitize_folder,
} from "../../src/shared/filename";
import type { RenameOptions } from "../../src/shared/types";

const prefix_rename: RenameOptions = {
  add_source_domain: true,
  domain_position: "prefix",
  separator: "_",
};

const suffix_rename: RenameOptions = {
  add_source_domain: true,
  domain_position: "suffix",
  separator: "-",
};

describe("apply_rename", () => {
  it("adds domain as prefix or suffix", () => {
    expect(apply_rename("photo.png", "fantia.jp", prefix_rename)).toBe("fantia.jp_photo.png");
    expect(apply_rename("photo.png", "fantia.jp", suffix_rename)).toBe("photo-fantia.jp.png");
  });

  it("skips rename when disabled or site empty", () => {
    expect(
      apply_rename("photo.png", "fantia.jp", { ...prefix_rename, add_source_domain: false })
    ).toBe("photo.png");
    expect(apply_rename("photo.png", "", prefix_rename)).toBe("photo.png");
  });
});

describe("build_classified_path", () => {
  it("joins folder and renamed basename", () => {
    expect(
      build_classified_path("Sites/Fantia", "/tmp/photo.png", "fantia.jp", prefix_rename)
    ).toBe("Sites/Fantia/fantia.jp_photo.png");
  });

  it("returns renamed basename when folder empty", () => {
    expect(build_classified_path("", "a.bin", "mega.nz", prefix_rename)).toBe("mega.nz_a.bin");
  });
});

describe("sanitize_folder", () => {
  it("keeps folders the browser accepts", () => {
    for (const folder of ["Work/Docs", "Media/Images", "圖片/2026 年", "v1.2", "COM0", "a~b", ""]) {
      expect(sanitize_folder(folder)).toBe(folder);
    }
    expect(sanitize_folder("/Abs/")).toBe("Abs");
    expect(sanitize_folder("A\\B")).toBe("A/B");
  });

  it.each([
    ["D:\\Media", "D_/Media"],
    ["Work: Docs", "Work_ Docs"],
    ["Docs ", "Docs"],
    ["../Up", "Up"],
    [".hidden", "hidden"],
    ["v1.", "v1"],
    ["~tmp~", "tmp"],
    ["A//./B", "A/B"],
    ["CON", "CON_"],
    ["con.txt/x", "con_.txt/x"],
    ["foo.local", "foo.local_"],
    ["x.LNK", "x.LNK_"],
    ["Sites/nas.local", "Sites/nas.local_"],
    ["a\u200bb\tc", "a_b_c"],
    ["👨\u200d👩", "👨_👩"],
    ["conin$", "conin$_"],
  ])("turns %j into %j", (input, expected) => {
    expect(sanitize_folder(input)).toBe(expected);
    expect(sanitize_folder(expected)).toBe(expected);
  });
});

describe("unsafe characters in the suggested path", () => {
  it.each(["|", ":", "/", "\\"])("replaces separator %j", (separator) => {
    expect(build_classified_path("Docs ", "a.zip", "x.test", { ...prefix_rename, separator })).toBe(
      "Docs/x.test_a.zip"
    );
  });

  it("keeps a domain suffix from producing a blocked extension", () => {
    expect(build_classified_path("Docs", "README", "nas.local", suffix_rename)).toBe(
      "Docs/README-nas.local_"
    );
  });
});

describe("is_unsafe_folder", () => {
  it("flags drive paths and parent segments only", () => {
    for (const folder of ["D:\\Media", "d:/x", " C:", "../Up", "A\\..\\B", "A/ .. "]) {
      expect(is_unsafe_folder(folder)).toBe(true);
    }
    for (const folder of ["Work/Docs", "Work: Docs", "A..B", "/Abs", ""]) {
      expect(is_unsafe_folder(folder)).toBe(false);
    }
  });
});
