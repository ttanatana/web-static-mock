import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer, { Browser, LaunchOptions, PuppeteerLifeCycleEvent } from "puppeteer";
import { captureCurrentPage, CaptureOptions } from "./capture-current.js";

type PageConfig = {
  path?: string;
  url?: string;
  output?: string;
  waitForSelector?: string;
  waitForTimeoutMs?: number;
  waitUntil?: PuppeteerLifeCycleEvent;
  extraHttpHeaders?: Record<string, string>;
  viewport?: {
    width: number;
    height: number;
  };
};

type PagesFile = {
  baseUrl?: string;
  outputDir?: string;
  waitUntil?: PuppeteerLifeCycleEvent;
  viewport?: {
    width: number;
    height: number;
  };
  extraHttpHeaders?: Record<string, string>;
  launchOptions?: LaunchOptions;
  pages: PageConfig[];
};

/**
 * pages.json を読み込み、各ページを静的化する。
 */
export async function buildMock(configPath: string): Promise<void> {
  const config = await readPagesFile(configPath);
  const outputDir = config.outputDir ?? "mock";
  const launchOptions = buildLaunchOptions(config.launchOptions);
  const browser = await puppeteer.launch(launchOptions);

  try {
    await processPages(browser, config, outputDir);
  } finally {
    await browser.close();
  }
}

async function readPagesFile(configPath: string): Promise<PagesFile> {
  const absoluteConfig = path.resolve(configPath);
  const raw = await fs.readFile(absoluteConfig, "utf-8");
  const parsed = JSON.parse(raw) as PagesFile;

  if (!parsed.pages?.length) {
    throw new Error("pages 配列が空です");
  }

  return parsed;
}

function buildLaunchOptions(overrides: LaunchOptions | undefined): LaunchOptions {
  return {
    headless: true,
    ...overrides,
  };
}

async function processPages(browser: Browser, config: PagesFile, outputDir: string): Promise<void> {
  const captureTasks = config.pages.map((pageConfig) => () =>
    captureSinglePage(browser, config, pageConfig, outputDir),
  );
  await runWithConcurrency(captureTasks, 5);
}

async function captureSinglePage(
  browser: Browser,
  config: PagesFile,
  pageConfig: PageConfig,
  outputDir: string,
): Promise<void> {
  const captureOptions = composeCaptureOptions(config, pageConfig, outputDir);
  console.log(`navigating: ${captureOptions.url}`);
  const { outputPath } = await captureCurrentPage(browser, captureOptions);
  console.log(`saved -> ${outputPath}`);
}

function composeCaptureOptions(
  config: PagesFile,
  pageConfig: PageConfig,
  outputDir: string,
): CaptureOptions {
  const url = resolveUrl(config.baseUrl, pageConfig);
  const waitUntil = pageConfig.waitUntil ?? config.waitUntil;
  const viewport = pageConfig.viewport ?? config.viewport;
  const extraHttpHeaders = pageConfig.extraHttpHeaders ?? config.extraHttpHeaders;

  return {
    url,
    outputDir,
    outputFilePath: pageConfig.output,
    waitForSelector: pageConfig.waitForSelector,
    waitForTimeoutMs: pageConfig.waitForTimeoutMs,
    waitUntil,
    extraHttpHeaders,
    viewport,
  };
}

type AsyncTask = () => Promise<void>;

async function runWithConcurrency(tasks: AsyncTask[], limit: number): Promise<void> {
  const queue = [...tasks];
  const runNext = async (): Promise<void> => {
    const task = queue.shift();
    if (!task) {
      return;
    }
    await task();
    await runNext();
  };

  const workerCount = Math.min(limit, queue.length);
  const workers = Array.from({ length: workerCount }, () => runNext());
  await Promise.all(workers);
}

function resolveUrl(baseUrl: string | undefined, page: PageConfig): string {
  if (page.url) {
    return page.url;
  }
  if (!baseUrl) {
    throw new Error("baseUrl が必要です");
  }
  const relativePath = page.path ?? "/";
  const fullUrl = new URL(relativePath, baseUrl);
  return fullUrl.toString();
}

async function runCli(): Promise<void> {
  const configPath = process.argv[2] ?? "pages.json";
  await buildMock(configPath);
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
