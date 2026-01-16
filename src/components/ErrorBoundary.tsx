"use client";

import React from "react";

type Props = {
  children: React.ReactNode;
  fallback?: React.ReactNode;
};

type State = {
  hasError: boolean;
};

export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: unknown) {
    // Intentionally minimal; avoid logging sensitive data.
    // You can wire this into a real logger later.
    console.error("UI error boundary caught:", error);
  }

  render() {
    if (this.state.hasError) {
      return (
        this.props.fallback ?? (
          <div className="notification is-danger is-light">
            Something went wrong in the UI. Refresh and try again.
          </div>
        )
      );
    }

    return this.props.children;
  }
}
