import { Component, type ErrorInfo, type ReactNode } from "react";
import { useI18n } from "@/i18n/I18nProvider";

interface ScreenErrorBoundaryInnerProps {
  resetKey: string;
  title: string;
  body: string;
  retryLabel: string;
  returnHomeLabel: string;
  onRetry?: () => void;
  onReturnHome?: () => void;
  children: ReactNode;
}

interface ScreenErrorBoundaryState {
  hasError: boolean;
}

class ScreenErrorBoundaryInner extends Component<
  ScreenErrorBoundaryInnerProps,
  ScreenErrorBoundaryState
> {
  state: ScreenErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ScreenErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Deliberately avoid printing raw props/state that could contain decrypted ledger values.
  }

  componentDidUpdate(prevProps: ScreenErrorBoundaryInnerProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  private handleRetry = () => {
    this.setState({ hasError: false });
    this.props.onRetry?.();
  };

  private handleReturnHome = () => {
    this.setState({ hasError: false });
    this.props.onReturnHome?.();
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <section
        className="panel screen-error-card"
        role="alert"
        aria-live="assertive"
        data-testid="screen-error-boundary"
      >
        <div className="screen-error-icon" aria-hidden="true">
          <svg
            width="28"
            height="28"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
            <line x1="12" y1="9" x2="12" y2="13" />
            <line x1="12" y1="17" x2="12.01" y2="17" />
          </svg>
        </div>
        <h2>{this.props.title}</h2>
        <p className="muted-text">{this.props.body}</p>
        <div className="form-actions">
          <button
            type="button"
            className="btn-primary"
            data-testid="screen-error-retry-btn"
            onClick={this.handleRetry}
          >
            {this.props.retryLabel}
          </button>
          {this.props.onReturnHome && (
            <button
              type="button"
              className="btn-subtle"
              data-testid="screen-error-go-home"
              onClick={this.handleReturnHome}
            >
              {this.props.returnHomeLabel}
            </button>
          )}
        </div>
      </section>
    );
  }
}

export interface ScreenErrorBoundaryProps {
  resetKey: string;
  onRetry?: () => void;
  onReturnHome?: () => void;
  children: ReactNode;
}

/**
 * Isolates unexpected render errors to the active screen so the sidebar,
 * screen navigation, and Lock book action always remain interactive.
 */
export function ScreenErrorBoundary({
  resetKey,
  onRetry,
  onReturnHome,
  children,
}: ScreenErrorBoundaryProps) {
  const { t } = useI18n();
  return (
    <ScreenErrorBoundaryInner
      resetKey={resetKey}
      title={t("screen-error-title")}
      body={t("screen-error-body")}
      retryLabel={t("screen-error-retry")}
      returnHomeLabel={t("screen-error-go-register")}
      onRetry={onRetry}
      onReturnHome={onReturnHome}
    >
      {children}
    </ScreenErrorBoundaryInner>
  );
}

export interface RootErrorBoundaryProps {
  onReload?: () => void;
  children: ReactNode;
}

/**
 * Top-level render error boundary mounted outside `I18nProvider` in `main.tsx`.
 * Prevents a blank white screen on catastrophic shell failures without ever
 * printing decrypted ledger state or error details.
 */
export class RootErrorBoundary extends Component<
  RootErrorBoundaryProps,
  ScreenErrorBoundaryState
> {
  state: ScreenErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ScreenErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Never log props/state that could contain decrypted ledger data.
  }

  private handleReload = () => {
    this.setState({ hasError: false });
    if (this.props.onReload) {
      this.props.onReload();
    } else if (typeof window !== "undefined") {
      window.location.reload();
    }
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <main className="auth-shell">
        <section
          className="auth-card"
          role="alert"
          aria-live="assertive"
          data-testid="root-error-boundary"
        >
          <h1>CaiShen</h1>
          <p className="muted-text">
            An unexpected display error occurred. Reload the window to continue.
          </p>
          <div className="form-actions">
            <button
              type="button"
              className="btn-primary"
              data-testid="root-error-reload-btn"
              onClick={this.handleReload}
            >
              Reload
            </button>
          </div>
        </section>
      </main>
    );
  }
}
