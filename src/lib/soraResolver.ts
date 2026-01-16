import {
  decodeHtmlEntities,
  extractMp4UrlsFromText,
  looksWatermarked,
  pickBestCandidate,
  uniq,
  validateSoraShareUrl,
} from "./soraShared";

export type SoraResolveWarning =
  | { type: "cors"; message: string }
  | { type: "proxy"; message: string; proxyUrl: string };

export type SoraVideoInfo = {
  url: string;
  host?: string;
  fileName?: string;
  contentLengthBytes?: number;
  contentType?: string;
};

export type SoraResolveResult = {
  shareUrl: string;
  video: SoraVideoInfo;
  warnings: SoraResolveWarning[];
  debug?: {
    usedProxy: boolean;
    candidates: string[];
  };
};

function extractCandidatesFromHtml(html: string): string[] {
  const candidates: string[] = [];

  // DOMParser is supported in browsers (client-side only).
  const doc = new DOMParser().parseFromString(html, "text/html");

  // <video src>, <source src>, data-src
  for (const video of Array.from(doc.querySelectorAll("video"))) {
    const src = video.getAttribute("src") || video.getAttribute("data-src");
    if (src) candidates.push(src);

    for (const source of Array.from(video.querySelectorAll("source"))) {
      const s = source.getAttribute("src") || source.getAttribute("data-src");
      if (s) candidates.push(s);
    }
  }

  // meta tags sometimes contain direct video URL
  for (const meta of Array.from(doc.querySelectorAll("meta"))) {
    const property = meta.getAttribute("property") || meta.getAttribute("name");
    if (!property) continue;

    const content = meta.getAttribute("content");
    if (!content) continue;

    const p = property.toLowerCase();
    if (
      p === "og:video" ||
      p === "og:video:url" ||
      p === "twitter:player:stream" ||
      p === "twitter:player:stream:url"
    ) {
      candidates.push(content);
    }
  }

  // fall back to raw scanning
  candidates.push(...extractMp4UrlsFromText(html));

  return uniq(
    candidates
      .map((u) => u.trim())
      .filter(Boolean)
      // Some pages embed relative URLs; these are unlikely for Sora video
      .filter((u) => u.startsWith("https://") || u.startsWith("http://"))
  );
}

async function fetchHtml(url: string): Promise<string> {
  const res = await fetch(url, {
    method: "GET",
    headers: {
      "Accept": "text/html,application/xhtml+xml",
    },
    // Share pages can require cookies; we try without them.
    credentials: "omit",
    referrerPolicy: "no-referrer",
    cache: "no-store",
    redirect: "follow",
  });

  if (!res.ok) {
    throw new Error(`Fetch failed (${res.status})`);
  }

  return await res.text();
}

async function fetchHtmlWithTimeout(url: string, timeoutMs: number): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: {
        "Accept": "text/html,application/xhtml+xml",
      },
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      redirect: "follow",
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`Fetch failed (${res.status})`);
    }

    return await res.text();
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchHtmlWithCorsFallback(
  shareUrl: string
): Promise<{ html: string; warnings: SoraResolveWarning[]; usedProxy: boolean }> {
  const warnings: SoraResolveWarning[] = [];

  // 1) Try direct fetch first.
  try {
    // Some environments hang on blocked cross-origin fetches; keep UX snappy.
    const html = await fetchHtmlWithTimeout(shareUrl, 6500);
    return { html, warnings, usedProxy: false };
  } catch (err) {
    warnings.push({
      type: "cors",
      message:
        "Direct fetch failed (often CORS or blocked). Trying a public proxy fallback.",
    });
  }

  // 2) Proxy fallbacks (can be flaky / rate-limited).
  // Production guidance: avoid public proxies. Enable only if you explicitly want them.
  const allowPublicProxies =
    process.env.NEXT_PUBLIC_ENABLE_PUBLIC_PROXIES === "true";

  if (!allowPublicProxies) {
    throw new Error(
      "Direct fetch is blocked (CORS). Public proxy fallback is disabled in production. Set NEXT_PUBLIC_ENABLE_PUBLIC_PROXIES=true if you want to allow it."
    );
  }

  const proxies = [
    (u: string) => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}`,
    (u: string) => `https://corsproxy.io/?${encodeURIComponent(u)}`,
  ];

  let lastError: unknown;
  for (const buildProxyUrl of proxies) {
    const proxyUrl = buildProxyUrl(shareUrl);
    try {
      const html = await fetchHtmlWithTimeout(proxyUrl, 9000);
      warnings.push({
        type: "proxy",
        message:
          "Used a free public proxy to bypass CORS. These can be unreliable or rate-limited.",
        proxyUrl,
      });
      return { html, warnings, usedProxy: true };
    } catch (err) {
      lastError = err;
    }
  }

  throw new Error(
    `Could not fetch share page HTML. ${
      lastError instanceof Error ? lastError.message : ""
    }`.trim()
  );
}

async function tryResolveViaServer(shareUrl: string): Promise<SoraResolveResult | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);

  try {
    const res = await fetch("/api/resolve", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ shareUrl }),
      signal: controller.signal,
    });

    if (!res.ok) {
      return null;
    }

    const data = (await res.json()) as {
      shareUrl: string;
      mp4Url: string;
      warnings?: SoraResolveWarning[];
      host?: string;
      contentLengthBytes?: number;
      contentType?: string;
      debug?: { candidates?: string[] };
    };

    if (!data?.mp4Url) return null;

    const urlObj = new URL(data.mp4Url);

    return {
      shareUrl: data.shareUrl ?? shareUrl,
      video: {
        url: data.mp4Url,
        host: data.host ?? urlObj.host,
        contentLengthBytes: data.contentLengthBytes,
        contentType: data.contentType,
      },
      warnings: data.warnings ?? [],
      debug: {
        usedProxy: false,
        candidates: data.debug?.candidates ?? [],
      },
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function tryHead(url: string): Promise<{
  contentLengthBytes?: number;
  contentType?: string;
}> {
  try {
    const res = await fetch(url, { method: "HEAD", redirect: "follow" });
    if (!res.ok) return {};

    const contentLengthRaw = res.headers.get("content-length") ?? undefined;
    const contentType = res.headers.get("content-type") ?? undefined;

    const contentLengthBytes = contentLengthRaw
      ? Number.parseInt(contentLengthRaw, 10)
      : undefined;

    return {
      contentLengthBytes:
        Number.isFinite(contentLengthBytes ?? Number.NaN) && contentLengthBytes
          ? contentLengthBytes
          : undefined,
      contentType,
    };
  } catch {
    return {};
  }
}

function guessFileName(url: string): string | undefined {
  try {
    const u = new URL(url);
    const last = u.pathname.split("/").filter(Boolean).pop();
    if (!last) return undefined;
    if (!last.toLowerCase().endsWith(".mp4")) return `${last}.mp4`;
    return last;
  } catch {
    return undefined;
  }
}

export async function resolveSoraShareToMp4(
  inputShareUrl: string
): Promise<SoraResolveResult> {
  const validation = validateSoraShareUrl(inputShareUrl);
  if (!validation.ok || !validation.normalized) {
    throw new Error(validation.reason ?? "Invalid Sora share link.");
  }

  const shareUrl = validation.normalized;

  // Prefer server-side resolver in production (no CORS; no public proxies).
  const serverResolved = await tryResolveViaServer(shareUrl);
  if (serverResolved) {
    return serverResolved;
  }

  const { html, warnings, usedProxy } = await fetchHtmlWithCorsFallback(shareUrl);

  const candidates = extractCandidatesFromHtml(html)
    .map((u) => decodeHtmlEntities(u))
    .filter((u) => u.toLowerCase().includes(".mp4"));

  if (!candidates.length) {
    throw new Error(
      "Couldn’t find an MP4 on that share page. OpenAI may have changed the page format or it may require authentication."
    );
  }

  // Prefer non-watermarked URLs
  const nonWatermarked = candidates.filter((u) => !looksWatermarked(u));
  const pool = nonWatermarked.length ? nonWatermarked : candidates;

  // Pick best candidate by heuristic
  const chosen = pickBestCandidate(pool);
  if (!chosen) {
    throw new Error(
      "Found candidates, but couldn’t pick a usable video URL. Try a different share link."
    );
  }

  // Optional HEAD to display file info (often blocked by CORS; best-effort only)
  const head = await tryHead(chosen);

  const urlObj = new URL(chosen);

  return {
    shareUrl,
    video: {
      url: chosen,
      host: urlObj.host,
      fileName: guessFileName(chosen),
      contentLengthBytes: head.contentLengthBytes,
      contentType: head.contentType,
    },
    warnings,
    debug: {
      usedProxy,
      candidates: pool.slice(0, 25),
    },
  };
}
