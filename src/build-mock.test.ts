import os from "node:os";
import path from "node:path";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { buildMock } from "./build-mock.js";

const testMocks = vi.hoisted(() => ({
  launch: vi.fn(),
  browserClose: vi.fn(),
  capture: vi.fn(),
}));

vi.mock("puppeteer", () => ({
  default: { launch: testMocks.launch },
  launch: testMocks.launch,
}));

vi.mock("./capture-current.js", () => ({
  captureCurrentPage: testMocks.capture,
}));

describe("buildMock", () => {
  const tempDirs: string[] = [];
  const createConfigFile = async (contents: unknown): Promise<string> => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "web-static-mock-test-"));
    tempDirs.push(dir);
    const filePath = path.join(dir, "pages.json");
    await writeFile(filePath, JSON.stringify(contents), "utf-8");
    return filePath;
  };

  const cleanupTempDirs = async (): Promise<void> => {
    await Promise.all(
      tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
    );
  };

  beforeEach(() => {
    vi.clearAllMocks();
    testMocks.browserClose.mockResolvedValue(undefined);
    testMocks.launch.mockResolvedValue({
      close: testMocks.browserClose,
    });
    testMocks.capture.mockImplementation(async (_browser, options) => ({
      outputPath: path.resolve(options.outputDir, options.outputFilePath ?? "index.html"),
    }));
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await cleanupTempDirs();
  });

  it("pages が空ならエラーになる", async () => {
    const configPath = await createConfigFile({ pages: [] });
    await expect(buildMock(configPath)).rejects.toThrow("pages 配列が空です");
    expect(testMocks.launch).not.toHaveBeenCalled();
  });

  it("baseUrl を持たない path 指定はエラーになる", async () => {
    const configPath = await createConfigFile({
      pages: [{ path: "/dashboard" }],
    });
    await expect(buildMock(configPath)).rejects.toThrow("baseUrl が必要です");
    expect(testMocks.launch).toHaveBeenCalledTimes(1);
    expect(testMocks.capture).not.toHaveBeenCalled();
    expect(testMocks.browserClose).toHaveBeenCalledTimes(1);
  });

  it("各ページ設定を captureCurrentPage に正しく伝搬する", async () => {
    const configPath = await createConfigFile({
      baseUrl: "https://example.com",
      outputDir: "mock-output",
      waitUntil: "networkidle2",
      viewport: { width: 1440, height: 900 },
      extraHttpHeaders: { "x-global": "1" },
      launchOptions: { headless: false, slowMo: 25 },
      pages: [
        {
          path: "/reports",
          waitForSelector: "#reports",
          waitForTimeoutMs: 150,
        },
        {
          url: "https://api.example.net/logs",
          output: "logs/data.json",
          waitUntil: "domcontentloaded",
          extraHttpHeaders: { Authorization: "Bearer token" },
          viewport: { width: 1024, height: 768 },
        },
      ],
    });

    await buildMock(configPath);

    expect(testMocks.launch).toHaveBeenCalledWith({
      headless: false,
      slowMo: 25,
    });
    expect(testMocks.capture).toHaveBeenCalledTimes(2);

    const firstCallOptions = testMocks.capture.mock.calls[0]?.[1];
    expect(firstCallOptions?.url).toBe("https://example.com/reports");
    expect(firstCallOptions?.outputDir).toBe("mock-output");
    expect(firstCallOptions?.waitForSelector).toBe("#reports");
    expect(firstCallOptions?.waitForTimeoutMs).toBe(150);
    expect(firstCallOptions?.waitUntil).toBe("networkidle2");
    expect(firstCallOptions?.extraHttpHeaders).toEqual({ "x-global": "1" });
    expect(firstCallOptions?.viewport).toEqual({ width: 1440, height: 900 });

    const secondCallOptions = testMocks.capture.mock.calls[1]?.[1];
    expect(secondCallOptions?.url).toBe("https://api.example.net/logs");
    expect(secondCallOptions?.outputFilePath).toBe("logs/data.json");
    expect(secondCallOptions?.waitUntil).toBe("domcontentloaded");
    expect(secondCallOptions?.extraHttpHeaders).toEqual({ Authorization: "Bearer token" });
    expect(secondCallOptions?.viewport).toEqual({ width: 1024, height: 768 });

    expect(testMocks.browserClose).toHaveBeenCalledTimes(1);
  });
});
