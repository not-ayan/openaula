import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : String(error),
    };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo) {
    console.error('[OpenAula] UI error:', error, info);
  }

  render() {
    if (!this.state.hasError) return this.props.children;

    return (
      <div className="min-h-screen bg-app text-ink flex items-center justify-center p-8">
        <div className="max-w-lg w-full rounded-2xl border border-rose-500/40 bg-panel p-6 space-y-4">
          <div>
            <div className="text-[10px] font-mono tracking-widest text-rose-400 uppercase">
              OpenAula
            </div>
            <h1 className="text-xl font-bold text-ink mt-1">Something went wrong</h1>
            <p className="text-xs text-ink-soft mt-2">
              The UI hit an unexpected error. Your keyboard settings were not reset by this
              screen. Reload to continue.
            </p>
          </div>
          <pre className="max-h-40 overflow-auto rounded-lg bg-panel-2 border border-line p-3 text-[11px] font-mono text-rose-300 whitespace-pre-wrap break-all">
            {this.state.message || 'Unknown error'}
          </pre>
          <button
            onClick={() => window.location.reload()}
            className="px-4 py-2 rounded-lg bg-primary hover:bg-primary/90 text-primary-ink text-xs font-bold"
          >
            Reload app
          </button>
        </div>
      </div>
    );
  }
}
