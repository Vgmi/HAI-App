import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let readable = error.message || 'An unexpected error occurred.';
    try {
      const parsed = JSON.parse(error.message) as { error?: string; operationType?: string; path?: string };
      if (parsed.error) {
        if (parsed.error.includes('Quota exceeded')) {
          readable = 'Firestore daily free-tier quota was reached. Quota resets tomorrow.';
        } else {
          readable = `Firebase ${parsed.operationType || 'operation'} failed (${parsed.path || 'workspace'}): ${parsed.error}`;
        }
      }
    } catch {
      // keep standard message
    }
    return { hasError: true, message: readable };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-[100dvh] w-full flex items-center justify-center bg-[var(--surface)] text-[var(--fg)] p-6">
          <div className="max-w-md w-full rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-6 space-y-3">
            <h1 className="text-[18px] font-bold">Something went wrong</h1>
            <p className="text-[13.5px] text-[var(--fg2)] leading-relaxed">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-[10px] bg-[var(--accent)] text-white text-[13.5px] font-semibold hover:opacity-90 cursor-pointer"
            >
              Reload HAI
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
