import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import type { Browser, HTTPResponse, Page } from "puppeteer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { captureCurrentPage } from "./capture-current.js";

type PageStub = Page & {
  on: ReturnType<typeof vi.fn>;
  off: ReturnType<typeof vi.fn>;
  removeAllListeners: ReturnType<typeof vi.fn>;
  setViewport: ReturnType<typeof vi.fn>;
  setExtraHTTPHeaders: ReturnType<typeof vi.fn>;
  setDefaultNavigationTimeout: ReturnType<typeof vi.fn>;
  waitForSelector: ReturnType<typeof vi.fn>;
  waitForNetworkIdle: ReturnType<typeof vi.fn>;
  goto: ReturnType<typeof vi.fn>;
  content: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
};

const createPageStub = (responses: HTTPResponse[], html: string): PageStub => {
  const responseHandlers: Array<(response: HTTPResponse) => void> = [];
  const stub: Partial<PageStub> = {};

  stub.goto = vi.fn(async (_url: string, _options: unknown) => {
    for (const handler of responseHandlers) {
      for (const response of responses) {
        handler(response);
      }
    }
  });
  stub.setViewport = vi.fn(async () => {});
  stub.setExtraHTTPHeaders = vi.fn(async () => {});
  stub.setDefaultNavigationTimeout = vi.fn(() => {});
  stub.waitForSelector = vi.fn(async () => {});
  stub.waitForNetworkIdle = vi.fn(async () => {});
  stub.content = vi.fn(async () => html);
  stub.close = vi.fn(async () => {});
  stub.removeAllListeners = vi.fn((event?: string) => {
    if (!event || event === "response") {
      responseHandlers.length = 0;
    }
    return stub as PageStub;
  });
  stub.off = vi.fn((event: string, handler: (response: HTTPResponse) => void) => {
    if (event === "response") {
      const index = responseHandlers.indexOf(handler);
      if (index >= 0) {
        responseHandlers.splice(index, 1);
      }
    }
    return stub as PageStub;
  });
  stub.on = vi.fn((event: string, handler: (response: HTTPResponse) => void) => {
    if (event === "response") {
      responseHandlers.push(handler);
    }
    return stub as PageStub;
  });

  return stub as PageStub;
};

const createMockBrowser = (
  responses: HTTPResponse[],
  html: string,
): { browser: Browser; page: PageStub } => {
  const page = createPageStub(responses, html);
  const newPage = vi.fn(async () => page);
  const browser = {
    newPage,
  } as unknown as Browser;
  return { browser, page };
};

const createAssetResponse = (
  urlStr: string,
  body: string,
  resourceType: "document" | "stylesheet" | "script" | "image" = "stylesheet",
) => {
  const bufferMock = vi.fn(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    return Buffer.from(body);
  });
  const response = {
    request: () => ({ resourceType: () => resourceType }),
    url: () => urlStr,
    buffer: bufferMock,
  } as unknown as HTTPResponse;
  return { response, bufferMock };
};

describe("captureCurrentPage", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it("HTML と同一オリジンのリソースを書き出す", async () => {
    const sameOrigin = createAssetResponse(
      "https://example.com/assets/app.js",
      "console.log('asset');",
    );
    const crossOrigin = createAssetResponse(
      "https://cdn.example.net/ignore.js",
      "console.log('ignore');",
    );
    const { browser, page } = createMockBrowser(
      [sameOrigin.response, crossOrigin.response],
      "<html><body id='reports'>ok</body></html>",
    );
    const outputDir = await mkdtemp(path.join(os.tmpdir(), "web-static-capture-"));
    tempDirs.push(outputDir);

    vi.useFakeTimers();
    const capturePromise = captureCurrentPage(browser, {
      url: "https://example.com/reports/",
      outputDir,
      outputFilePath: "reports/page.html",
      waitForSelector: "#reports",
      waitForTimeoutMs: 20,
      waitUntil: "networkidle2",
      extraHttpHeaders: { "x-test": "1" },
      navigationTimeoutMs: 5000,
      viewport: { width: 1200, height: 800 },
    });
    await vi.runAllTimersAsync();
    const result = await capturePromise;
    vi.useRealTimers();

    expect(result.outputPath).toBe(path.resolve(outputDir, "reports/page.html"));
    await expect(readFile(result.outputPath, "utf-8")).resolves.toContain("reports");
    const assetPath = path.resolve(outputDir, "reports", "assets/app.js");
    await expect(readFile(assetPath, "utf-8")).resolves.toContain("asset");
    await expect(stat(path.resolve(outputDir, "reports", "ignore.js"))).rejects.toThrow();
    expect(sameOrigin.bufferMock).toHaveBeenCalledTimes(1);
    expect(crossOrigin.bufferMock).not.toHaveBeenCalled();

    expect(page.setViewport).toHaveBeenCalledWith({ width: 1200, height: 800 });
    expect(page.setExtraHTTPHeaders).toHaveBeenCalledWith({ "x-test": "1" });
    expect(page.setDefaultNavigationTimeout).toHaveBeenCalledWith(5000);
    expect(page.goto).toHaveBeenCalledWith("https://example.com/reports/", {
      waitUntil: "networkidle2",
      timeout: 5000,
    });
    expect(page.waitForSelector).toHaveBeenCalledWith("#reports");
    expect(page.waitForNetworkIdle).toHaveBeenCalledTimes(1);
    expect(page.off).toHaveBeenCalledWith("response", expect.any(Function));
    expect(page.close).toHaveBeenCalledTimes(1);
  });

  it("outputFilePath 未指定でも URL 由来の保存パスを返す", async () => {
    const { browser, page } = createMockBrowser([], "<html><body>simple</body></html>");
    const outputDir = await mkdtemp(path.join(os.tmpdir(), "web-static-capture-simple-"));
    tempDirs.push(outputDir);

    const result = await captureCurrentPage(browser, {
      url: "https://example.com/",
      outputDir,
    });

    expect(result.outputPath).toBe(path.resolve(outputDir, "example.com/index.html"));
    await expect(readFile(result.outputPath, "utf-8")).resolves.toContain("simple");
    expect(page.setViewport).not.toHaveBeenCalled();
    expect(page.setExtraHTTPHeaders).not.toHaveBeenCalled();
    expect(page.setDefaultNavigationTimeout).not.toHaveBeenCalled();
    expect(page.waitForSelector).not.toHaveBeenCalled();
    expect(page.waitForNetworkIdle).toHaveBeenCalledTimes(1);
  });
});
