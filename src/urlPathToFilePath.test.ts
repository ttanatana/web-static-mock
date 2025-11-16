import crypto from "node:crypto";
import { describe, it, expect } from "vitest";
import { urlPathToFilePath } from "./urlPathToFilePath.js";

// 変換仕様: ルート/ホスト/クエリの扱いを検証

describe("urlPathToFilePath", () => {
  it("パスのみ指定時は従来通り index.html 補完", () => {
    expect(urlPathToFilePath("/")).toBe("index.html");
    expect(urlPathToFilePath("")).toBe("index.html");
    expect(urlPathToFilePath("/foo/bar/"))
      .toBe("foo/bar/index.html");
  });

  it("絶対 URL ではホスト名ディレクトリを付与する", () => {
    expect(urlPathToFilePath("https://example.com/"))
      .toBe("example.com/index.html");
    expect(urlPathToFilePath("https://static.example.net/foo.json"))
      .toBe("static.example.net/foo.json");
  });

  it("オプションでホスト付与を抑制できる", () => {
    expect(urlPathToFilePath("https://example.com/foo", { includeHost: false }))
      .toBe("foo/index.html");
  });

  it("クエリパラメータを key=value 形式でディレクトリ化する", () => {
    expect(urlPathToFilePath("https://preview.example.dev/search/hotel?hotel_code=420018"))
      .toBe("preview.example.dev/search/hotel/hotel_code=420018/index.html");

    expect(urlPathToFilePath("https://example.com/list?q=foo&q=bar&page=2"))
      .toBe("example.com/list/q=foo/q=bar/page=2/index.html");
  });

  it("ハッシュやクエリ付きのパスも安全に処理する", () => {
    expect(urlPathToFilePath("/foo/bar.html?x=1#y"))
      .toBe("foo/x=1/bar.html");
  });

  it("相対指定でもクエリパラメータをディレクトリに展開する", () => {
    expect(urlPathToFilePath("/search/hotel?hotel_code=420018"))
      .toBe("search/hotel/hotel_code=420018/index.html");
  });

  it("相対 URL ではホスト名を付けずにフラットな構造を維持する", () => {
    expect(urlPathToFilePath("/foo/bar"))
      .toBe("foo/bar/index.html");
  });

  it("ホスト名を含める設定でも空ディレクトリを自動で除去する", () => {
    expect(urlPathToFilePath("https://example.com///foo//"))
      .toBe("example.com/foo/index.html");
  });

  it("クエリディレクトリが長すぎる場合はハッシュ付きで短縮する", () => {
    const longValue = "a".repeat(400);
    const result = urlPathToFilePath(`https://example.com/api?token=${longValue}`);
    const segments = result.split("/");
    const querySegment = segments.at(-2);
    const expectedHash = crypto
      .createHash("sha256")
      .update(`token=${encodeURIComponent(longValue)}`)
      .digest("hex")
      .slice(0, 10);

    expect(querySegment?.startsWith("token=")).toBe(true);
    expect(querySegment?.length).toBeLessThanOrEqual(120);
    expect(querySegment?.endsWith(`_${expectedHash}`)).toBe(true);
  });
});
