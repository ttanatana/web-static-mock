import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer, { Browser, HTTPResponse, Page, PuppeteerLifeCycleEvent } from "puppeteer";
import { urlPathToFilePath } from "./urlPathToFilePath.js";

export type CaptureOptions = {
  url: string;
  outputDir: string;
  outputFilePath?: string;
  waitForSelector?: string;
  waitForTimeoutMs?: number;
  waitUntil?: PuppeteerLifeCycleEvent;
  extraHttpHeaders?: Record<string, string>;
  navigationTimeoutMs?: number;
  viewport?: {
    width: number;
    height: number;
  };
};

/**
 * HTML を取得してファイルへ保存し、保存先パスを返す。
 */
export async function captureCurrentPage(
  browser: Browser,
  options: CaptureOptions,
): Promise<{ outputPath: string }> {
  const page = await browser.newPage();
  const targetUrl = new URL(options.url);
  const { outputPath, pageDir } = resolveOutputLocation(options, targetUrl);
  const tracker = createResourceTracker(page, targetUrl.origin, pageDir);

  try {
    await applyPageOptions(page, options);
    await navigateAndAwait(page, options);
    await persistHtml(page, outputPath, pageDir);
    await tracker.flush(options.navigationTimeoutMs);
    return { outputPath };
  } finally {
    tracker.dispose();
    await page.close();
  }
}

function resolveOutputLocation(options: CaptureOptions, targetUrl: URL): {
  outputPath: string;
  pageDir: string;
} {
  const resolvedOutput = options.outputFilePath ?? urlPathToFilePath(targetUrl);
  const outputPath = path.resolve(options.outputDir, resolvedOutput);
  const pageDir = path.dirname(outputPath);
  return { outputPath, pageDir };
}

async function applyPageOptions(page: Page, options: CaptureOptions): Promise<void> {
  if (options.viewport) {
    await page.setViewport(options.viewport);
  }

  if (options.navigationTimeoutMs !== undefined) {
    page.setDefaultNavigationTimeout(options.navigationTimeoutMs);
  }

  if (options.extraHttpHeaders) {
    await page.setExtraHTTPHeaders(options.extraHttpHeaders);
  }
}

async function navigateAndAwait(page: Page, options: CaptureOptions): Promise<void> {
  await page.goto(options.url, {
    waitUntil: options.waitUntil ?? "networkidle0",
    timeout: options.navigationTimeoutMs,
  });

  if (options.waitForSelector) {
    await page.waitForSelector(options.waitForSelector);
  }

  if (options.waitForTimeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, options.waitForTimeoutMs));
  }
}

async function persistHtml(page: Page, outputPath: string, pageDir: string): Promise<void> {
  const html = await page.content();
  await fs.mkdir(pageDir, { recursive: true });
  await fs.writeFile(outputPath, html, "utf-8");
}

type ResourceTracker = {
  flush: (timeoutMs: number | undefined) => Promise<void>;
  dispose: () => void;
};

function createResourceTracker(page: Page, targetOrigin: string, pageDir: string): ResourceTracker {
  const pendingResourceTasks = new Set<Promise<void>>();
  const savedResourceFiles = new Set<string>();

  const handleResponse = (response: HTTPResponse): void => {
    const task = saveResourceFromResponse(response, targetOrigin, pageDir, savedResourceFiles);
    if (!task) {
      return;
    }
    pendingResourceTasks.add(task);
    task.finally(() => {
      pendingResourceTasks.delete(task);
    });
  };

  page.on("response", handleResponse);

  const flush = async (timeoutMs: number | undefined): Promise<void> => {
    await waitForNetworkIdle(page, timeoutMs);
    while (pendingResourceTasks.size > 0) {
      const tasks = Array.from(pendingResourceTasks);
      await Promise.allSettled(tasks);
    }
  };

  const dispose = (): void => {
    if (typeof page.off === "function") {
      page.off("response", handleResponse);
      return;
    }
    const legacyPage = page as { removeListener?: Page["off"] };
    legacyPage.removeListener?.("response", handleResponse);
  };

  return { flush, dispose };
}

function saveResourceFromResponse(
  response: HTTPResponse,
  targetOrigin: string,
  pageDir: string,
  savedFiles: Set<string>,
): Promise<void> | undefined {
  const request = response.request();
  if (request.resourceType() === "document") {
    return undefined;
  }

  const url = (() => {
    try {
      return new URL(response.url());
    } catch {
      return undefined;
    }
  })();
  if (!url) {
    return undefined;
  }

  if (!isHttpProtocol(url) || url.origin !== targetOrigin) {
    return undefined;
  }

  return (async () => {
    try {
      const buffer = await response.buffer();
      if (!buffer.length) {
        return;
      }
      const relativePath = urlPathToFilePath(url, { includeHost: false });
      const assetPath = path.resolve(pageDir, relativePath);
      if (savedFiles.has(assetPath)) {
        return;
      }
      await fs.mkdir(path.dirname(assetPath), { recursive: true });
      await fs.writeFile(assetPath, buffer);
      savedFiles.add(assetPath);
    } catch (error) {
      console.warn(`リソース保存に失敗: ${response.url()}`, error);
    }
  })();
}

async function waitForNetworkIdle(page: Page, timeoutMs: number | undefined): Promise<void> {
  try {
    await page.waitForNetworkIdle({ idleTime: 500, timeout: timeoutMs });
  } catch {
    // ネットワークアイドル待機に時間がかかる場合はそのまま継続
  }
}

function isHttpProtocol(url: URL): boolean {
  return url.protocol === "http:" || url.protocol === "https:";
}

/**
 * 単体 CLI 実行時のハンドラ。
 */
async function runCli(): Promise<void> {
  const args = process.argv.slice(2);
  const url = args.shift();
  if (!url) {
    console.error(
      "使用方法: npm run capture -- <url> [outputDir] [waitForTimeoutMs] [navigationTimeoutMs]",
    );
    process.exit(1);
  }

  const isNumericString = (value: string | undefined): value is string => {
    if (value === undefined) {
      return false;
    }
    const num = Number(value);
    return Number.isFinite(num) && num >= 0;
  };

  const { outputDir, initialWaitForTimeoutMsArg } = (() => {
    if (args.length === 0) {
      return { outputDir: "mock", initialWaitForTimeoutMsArg: undefined as string | undefined };
    }
    const candidate = args[0];
    if (isNumericString(candidate)) {
      return { outputDir: "mock", initialWaitForTimeoutMsArg: args.shift() };
    }
    return {
      outputDir: args.shift() ?? "mock",
      initialWaitForTimeoutMsArg: undefined,
    };
  })();

  const secondWaitForTimeoutMsArg = args.length > 0 ? args.shift() : undefined;
  const waitForTimeoutMsArg = secondWaitForTimeoutMsArg ?? initialWaitForTimeoutMsArg;

  const navigationTimeoutMsArg = args.length > 0 ? args.shift() : undefined;

  if (args.length > 0) {
    console.error(
      "使用方法: npm run capture -- <url> [outputDir] [waitForTimeoutMs] [navigationTimeoutMs]",
    );
    process.exit(1);
  }

  const waitForTimeoutMs = (() => {
    if (waitForTimeoutMsArg === undefined) {
      return undefined as number | undefined;
    }
    const parsed = Number(waitForTimeoutMsArg);
    if (Number.isNaN(parsed) || parsed < 0) {
      console.error("waitForTimeoutMs には 0 以上の数値を指定してください");
      process.exit(1);
    }
    return parsed;
  })();

  const navigationTimeoutMs = (() => {
    if (navigationTimeoutMsArg === undefined) {
      return undefined as number | undefined;
    }
    const parsed = Number(navigationTimeoutMsArg);
    if (Number.isNaN(parsed) || parsed < 0) {
      console.error("navigationTimeoutMs には 0 以上の数値を指定してください");
      process.exit(1);
    }
    return parsed;
  })();

  const browser = await puppeteer.launch({ headless: true });
  try {
    const { outputPath } = await captureCurrentPage(browser, {
      url,
      outputDir,
      waitForTimeoutMs,
      navigationTimeoutMs,
    });
    console.log(`saved: ${outputPath}`);
  } finally {
    await browser.close();
  }
}

const isDirectRun = (() => {
  const currentPath = fileURLToPath(import.meta.url);
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  return currentPath === path.resolve(entry);
})();

if (isDirectRun) {
  runCli().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
