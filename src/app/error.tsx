"use client";

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main style={{ minHeight: "100vh", padding: "2rem 1rem" }}>
      <div className="container" style={{ maxWidth: 860 }}>
        <div className="notification is-danger is-light">
          <h1 className="title is-5">Something went wrong</h1>
          <p className="content">{error?.message ?? "Unexpected error."}</p>
          <button type="button" onClick={reset} className="button is-primary">
            Try again
          </button>
        </div>
      </div>
    </main>
  );
}
