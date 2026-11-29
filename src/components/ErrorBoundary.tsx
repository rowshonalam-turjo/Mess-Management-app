import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

function parseReadableError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? 'Unexpected application error.');
  if (raw.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as { error?: string; operationType?: string; path?: string | null };
      if (parsed && typeof parsed.error === 'string') {
        if (
          parsed.error.includes('permission-denied') ||
          parsed.error.toLowerCase().includes('insufficient permissions')
        ) {
          return 'Permission denied while accessing workspace data. Please sign in with a verified account or refresh.';
        }
        return parsed.error;
      }
    } catch {
      // Fall through to raw message
    }
  }
  return raw || 'Something went wrong while rendering MessLedger.';
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: parseReadableError(error),
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Uncaught MessLedger error:', error, info.componentStack);
  }

  private handleReload = () => {
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="obsidian-canvas min-h-screen text-[#dfe2ef] flex items-center justify-center p-4">
          <div className="w-full max-w-md glass-level-2 rounded-3xl p-6 space-y-4 text-center">
            <div className="w-12 h-12 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center mx-auto text-[#FB7185]">
              <AlertTriangle className="w-6 h-6" aria-hidden="true" />
            </div>
            <h1 className="font-display text-lg font-semibold text-white">
              Something went wrong
            </h1>
            <p className="text-xs text-[#FB7185] leading-relaxed">{this.state.message}</p>
            <button
              type="button"
              onClick={this.handleReload}
              className="min-h-[42px] px-5 py-2 rounded-full text-xs font-semibold btn-primary-emerald inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Reload MessLedger
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
