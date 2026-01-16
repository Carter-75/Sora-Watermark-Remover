"use client";

import { useMemo, useRef, useState } from "react";

import { ErrorBoundary } from "../components/ErrorBoundary";
import {
  resolveSoraShareToMp4,
  type SoraResolveResult,
} from "../lib/soraResolver";
import { validateSoraShareUrl } from "../lib/soraShared";

import styles from "./page.module.css";

function formatBytes(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes)) return "—";
  const mb = bytes / (1024 * 1024);
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

export default function Home() {
  const [input, setInput] = useState("");
  const [status, setStatus] = useState<
    "idle" | "loading" | "success" | "error"
  >("idle");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SoraResolveResult | null>(null);
  const [videoMeta, setVideoMeta] = useState<{
    durationSec?: number;
    width?: number;
    height?: number;
  }>({});
  const [playbackError, setPlaybackError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const validation = useMemo(() => validateSoraShareUrl(input), [input]);

  async function onGetHd() {
    setPlaybackError(null);
    setVideoMeta({});

    const v = validateSoraShareUrl(input);
    if (!v.ok || !v.normalized) {
      setStatus("error");
      setError(v.reason ?? "Invalid Sora link.");
      setResult(null);
      return;
    }

    abortRef.current?.abort();
    abortRef.current = new AbortController();

    setStatus("loading");
    setError(null);
    setResult(null);

    try {
      // Note: We don't currently plumb AbortController into the resolver fetch calls
      // to keep it simple. If you want cancel, pass signal through.
      const resolved = await resolveSoraShareToMp4(v.normalized);
      setResult(resolved);
      setStatus("success");
    } catch (e) {
      const message =
        e instanceof Error
          ? e.message
          : "Something went wrong while fetching/parsing the share link.";
      setStatus("error");
      setError(message);
      setResult(null);
    }
  }

  return (
    <main className={styles.main}>
      <div className={styles.shell}>
        <header className={styles.header}>
          <h1 className="title is-3">Sora HD Link Helper</h1>
          <p className="subtitle is-6 has-text-grey-lighter">
            Paste a Sora share link, extract the direct MP4, preview, and download.
          </p>
        </header>

        <ErrorBoundary>
          <div className={`card ${styles.card}`}>
            <div className="card-content">
              <div className="field">
                <label className="label">Sora share link</label>
                <div className={`control ${styles.controlsRow}`}>
                  <input
                    className={`input is-large ${styles.input}`}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder="https://sora.openai.com/p/s_xxxxxxxx"
                    inputMode="url"
                    autoCapitalize="none"
                    autoCorrect="off"
                  />
                  <button
                    type="button"
                    onClick={onGetHd}
                    disabled={status === "loading" || !validation.ok}
                    className="button is-primary is-large"
                  >
                    Get HD Video
                  </button>
                </div>
                {!validation.ok && input.trim().length > 0 && (
                  <p className="help has-text-grey">{validation.reason}</p>
                )}
              </div>

              {status === "loading" && (
                <div className={styles.noticeRow}>
                  <span className={styles.loader} aria-hidden="true" />
                  <span>Fetching + parsing… this often takes ~5 seconds.</span>
                </div>
              )}

              {status === "error" && error && (
                <div className={`notification is-danger is-light ${styles.notice}`}>
                  {error}
                </div>
              )}

              {status === "success" && result && (
                <div className={styles.results}>
                  {result.warnings.length > 0 && (
                    <div className={`notification is-warning is-light ${styles.notice}`}>
                      <strong>Heads up</strong>
                      <ul>
                        {result.warnings.map((w, idx) => (
                          <li key={idx}>{w.message}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className={styles.videoFrame}>
                    <video
                      src={result.video.url}
                      controls
                      playsInline
                      className={styles.video}
                      onLoadedMetadata={(e) => {
                        try {
                          const v = e.currentTarget;
                          setVideoMeta({
                            durationSec: Number.isFinite(v.duration)
                              ? v.duration
                              : undefined,
                            width: v.videoWidth || undefined,
                            height: v.videoHeight || undefined,
                          });
                        } catch {
                          // ignore
                        }
                      }}
                      onError={() => {
                        setPlaybackError(
                          "Preview failed to load (the CDN may block in-browser playback). You can still use the direct download link below."
                        );
                      }}
                    />
                  </div>

                  {playbackError && (
                    <div className={`notification is-warning is-light ${styles.notice}`}>
                      {playbackError}
                    </div>
                  )}

                  <div className={`card ${styles.subCard}`}>
                    <div className="card-content">
                      <div className={styles.metaGrid}>
                        <div>
                          <span className={styles.metaLabel}>Host:</span> {result.video.host ?? "—"}
                        </div>
                        <div>
                          <span className={styles.metaLabel}>Size (best effort):</span> {formatBytes(result.video.contentLengthBytes)}
                        </div>
                        <div>
                          <span className={styles.metaLabel}>Type (best effort):</span> {result.video.contentType ?? "—"}
                        </div>
                        <div>
                          <span className={styles.metaLabel}>Dimensions:</span>{" "}
                          {videoMeta.width && videoMeta.height
                            ? `${videoMeta.width}×${videoMeta.height}`
                            : "—"}
                        </div>
                        <div>
                          <span className={styles.metaLabel}>Duration:</span>{" "}
                          {videoMeta.durationSec
                            ? `${Math.round(videoMeta.durationSec)}s`
                            : "—"}
                        </div>
                      </div>

                      <div className={styles.actionsRow}>
                        <a
                          href={result.video.url}
                          download
                          className="button is-primary is-large"
                        >
                          Download HD
                        </a>
                        <a
                          href={result.video.url}
                          target="_blank"
                          rel="noreferrer"
                          className="button is-link is-light"
                        >
                          Open direct MP4
                        </a>
                      </div>

                      <p className={styles.rawUrl}>{result.video.url}</p>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </ErrorBoundary>

        <footer className={styles.footer}>
          Personal helper — respect OpenAI terms. May break if OpenAI updates CDN/auth.
        </footer>
      </div>
    </main>
  );
}
