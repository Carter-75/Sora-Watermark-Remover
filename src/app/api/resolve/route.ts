import { NextResponse } from "next/server";

import {
	decodeHtmlEntities,
	extractMp4UrlsFromText,
	looksWatermarked,
	pickBestCandidate,
	uniq,
	validateSoraShareUrl,
} from "@/lib/soraShared";

type ResolveRequestBody = {
	shareUrl?: string;
};

function isAllowedShareHost(host: string): boolean {
	return host === "sora.openai.com" || host === "sora.chatgpt.com";
}

function extractCandidatesFromHtmlServer(html: string): string[] {
	const candidates: string[] = [];

	// Extract URLs from common meta tags
	const metaTags = html.match(/<meta\b[^>]*>/gi) ?? [];
	for (const tag of metaTags) {
		const propertyMatch = tag.match(/\b(property|name)\s*=\s*(["'])(.*?)\2/i);
		const contentMatch = tag.match(/\bcontent\s*=\s*(["'])(.*?)\1/i);

		const key = propertyMatch?.[3]?.toLowerCase();
		const content = contentMatch?.[2];
		if (!key || !content) continue;

		if (
			key === "og:video" ||
			key === "og:video:url" ||
			key === "twitter:player:stream" ||
			key === "twitter:player:stream:url"
		) {
			candidates.push(content);
		}
	}

	// Fallback: scan raw HTML for mp4 URLs
	candidates.push(...extractMp4UrlsFromText(html));

	return uniq(
		candidates
			.map((u) => decodeHtmlEntities(u.trim()))
			.filter(Boolean)
			.filter((u) => u.startsWith("https://") || u.startsWith("http://"))
			.filter((u) => u.toLowerCase().includes(".mp4"))
	);
}

async function fetchWithTimeout(url: string, timeoutMs: number): Promise<Response> {
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), timeoutMs);
	try {
		return await fetch(url, {
			method: "GET",
			headers: {
				Accept: "text/html,application/xhtml+xml",
				// Some CDNs behave better with a UA.
				"User-Agent": "Sora-Watermark-Remover/1.0 (+Next.js)",
			},
			redirect: "follow",
			cache: "no-store",
			signal: controller.signal,
		});
	} finally {
		clearTimeout(timeout);
	}
}

async function headMetadata(
	url: string
): Promise<{ contentLengthBytes?: number; contentType?: string }> {
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), 6000);

	try {
		const res = await fetch(url, {
			method: "HEAD",
			redirect: "follow",
			cache: "no-store",
			signal: controller.signal,
		});

		if (!res.ok) return {};

		const len = res.headers.get("content-length");
		const type = res.headers.get("content-type");

		return {
			contentLengthBytes: len ? Number(len) : undefined,
			contentType: type ?? undefined,
		};
	} catch {
		return {};
	} finally {
		clearTimeout(timeout);
	}
}

export async function POST(req: Request): Promise<Response> {
	let body: ResolveRequestBody;
	try {
		body = (await req.json()) as ResolveRequestBody;
	} catch {
		return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
	}

	const shareUrlRaw = body.shareUrl;
	if (!shareUrlRaw) {
		return NextResponse.json({ error: "Missing shareUrl." }, { status: 400 });
	}

	const validation = validateSoraShareUrl(shareUrlRaw);
	if (!validation.ok || !validation.normalized) {
		return NextResponse.json(
			{ error: validation.reason ?? "Invalid Sora share link." },
			{ status: 400 }
		);
	}

	const shareUrl = validation.normalized;

	// SSRF protection: only fetch the official share page hosts.
	const share = new URL(shareUrl);
	if (share.protocol !== "https:" || !isAllowedShareHost(share.host)) {
		return NextResponse.json(
			{ error: "Share URL host not allowed." },
			{ status: 400 }
		);
	}

	let html: string;
	try {
		const res = await fetchWithTimeout(shareUrl, 9000);
		if (!res.ok) {
			return NextResponse.json(
				{ error: `Fetch failed (${res.status}).` },
				{ status: 502 }
			);
		}
		html = await res.text();
	} catch {
		return NextResponse.json(
			{ error: "Failed to fetch share page." },
			{ status: 502 }
		);
	}

	const candidates = extractCandidatesFromHtmlServer(html);
	const nonWatermarked = candidates.filter((u) => !looksWatermarked(u));
	const pool = nonWatermarked.length ? nonWatermarked : candidates;
	const mp4Url = pickBestCandidate(pool);

	if (!mp4Url) {
		return NextResponse.json(
			{ error: "No MP4 URL found on share page." },
			{ status: 404 }
		);
	}

	const host = new URL(mp4Url).host;
	const { contentLengthBytes, contentType } = await headMetadata(mp4Url);

	const debugEnabled = process.env.NODE_ENV !== "production";

	return NextResponse.json({
		shareUrl,
		mp4Url,
		host,
		contentLengthBytes,
		contentType,
		debug: debugEnabled ? { candidates } : undefined,
	});
}
