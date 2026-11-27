import { Component, type ErrorInfo, type ReactNode } from "react";
import { useI18n } from "@/i18n/I18nProvider";

interface ScreenErrorBoundaryInnerProps {
  resetKey: string;
  title: string;
  body: string;
  retryLabel: string;
  onRetry?: () => void;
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

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <section
        className="panel"
        role="alert"
        aria-live="assertive"
        data-testid="screen-error-boundary"
      >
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
        </div>
      </section>
    );
  }
}

export interface ScreenErrorBoundaryProps {
  resetKey: string;
  onRetry?: () => void;
  children: ReactNode;
}

/**
 * Isolates unexpected render errors to the active screen so the sidebar,
 * screen navigation, and Lock book action always remain interactive.
 */
export function ScreenErrorBoundary({
  resetKey,
  onRetry,
  children,
}: ScreenErrorBoundaryProps) {
  const { t } = useI18n();
  return (
    <ScreenErrorBoundaryInner
      resetKey={resetKey}
      title={t("screen-error-title")}
      body={t("screen-error-body")}
      retryLabel={t("screen-error-retry")}
      onRetry={onRetry}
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
