export type ShareValidation = {
  ok: boolean;
  normalized?: string;
  reason?: string;
};

const SHARE_URL_RE =
  /^https:\/\/sora\.(openai\.com|chatgpt\.com)\/p\/(s_[A-Za-z0-9]+|[A-Za-z0-9_-]+)(?:[/?#]|$)/;

export function validateSoraShareUrl(input: string): ShareValidation {
  const trimmed = input.trim();
  if (!trimmed) return { ok: false, reason: "Paste a Sora share link first." };

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { ok: false, reason: "That doesn’t look like a valid URL." };
  }

  if (url.protocol !== "https:") {
    return { ok: false, reason: "Link must start with https://" };
  }

  const normalized = `${url.origin}${url.pathname}`;
  if (!SHARE_URL_RE.test(normalized)) {
    return {
      ok: false,
      reason:
        "Link must look like https://sora.openai.com/p/s_xxxxxxxx (or sora.chatgpt.com).",
    };
  }

  return { ok: true, normalized };
}

export function looksWatermarked(url: string): boolean {
  const lowered = url.toLowerCase();
  return (
    lowered.includes("_wm") ||
    lowered.includes("watermark") ||
    lowered.includes("/wm/") ||
    lowered.includes("-wm")
  );
}

export function scoreCandidate(url: string): number {
  const lowered = url.toLowerCase();
  let score = 0;

  if (lowered.includes("videos.openai.com")) score += 80;
  if (/https:\/\/videos\d+\./.test(lowered)) score += 20;
  if (lowered.includes("src.mp4")) score += 25;
  if (lowered.endsWith(".mp4")) score += 10;

  if (looksWatermarked(lowered)) score -= 200;

  return score;
}

export function extractMp4UrlsFromText(text: string): string[] {
  const out: string[] = [];
  const re = /https?:\/\/[^\s"'<>\\]+?\.mp4(?:\?[^\s"'<>\\]+)?/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    out.push(match[0]);
  }
  return out;
}

export function pickBestCandidate(candidates: string[]): string | undefined {
  const scored = candidates
    .map((u) => ({ url: u, score: scoreCandidate(u) }))
    .sort((a, b) => b.score - a.score);
  return scored[0]?.url;
}

export function uniq(items: string[]): string[] {
  return Array.from(new Set(items));
}

export function decodeHtmlEntities(s: string): string {
  // Fast minimal decode for common cases in attributes/JSON.
  return s.replace(/&amp;/g, "&");
}
