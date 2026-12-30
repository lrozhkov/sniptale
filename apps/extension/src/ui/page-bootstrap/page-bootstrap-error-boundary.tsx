import React from 'react';
import { translate } from '../../platform/i18n';
import { catalogs } from 'sniptale:i18n/bootstrap';

interface PageBootstrapErrorBoundaryProps {
  children: React.ReactNode;
  onError?: (error: Error, errorInfo: React.ErrorInfo) => void;
}

interface PageBootstrapErrorBoundaryState {
  hasError: boolean;
}

const fallbackShellStyle: React.CSSProperties = {
  alignItems: 'center',
  background: 'var(--sniptale-color-surface-canvas, #eef2f7)',
  display: 'flex',
  fontFamily: '"Segoe UI", sans-serif',
  inset: 0,
  justifyContent: 'center',
  padding: '24px',
  position: 'fixed',
  textAlign: 'center',
};

const fallbackPanelStyle: React.CSSProperties = {
  background: 'var(--sniptale-color-surface-panel, #fff)',
  color: 'var(--sniptale-color-text-primary, #172033)',
  border: '1px solid var(--sniptale-color-border-soft, rgba(23, 32, 51, 0.12))',
  borderRadius: '16px',
  boxShadow: 'var(--sniptale-shadow-floating, 0 18px 50px rgba(23, 32, 51, 0.12))',
  maxWidth: '420px',
  padding: '24px',
};

const fallbackTitleStyle: React.CSSProperties = {
  fontSize: '18px',
  fontWeight: 600,
  margin: 0,
};

const fallbackBodyStyle: React.CSSProperties = {
  color: 'var(--sniptale-color-text-secondary, #43506a)',
  fontSize: '14px',
  lineHeight: 1.5,
  margin: '12px 0 0',
};

export class PageBootstrapErrorBoundary extends React.Component<
  PageBootstrapErrorBoundaryProps,
  PageBootstrapErrorBoundaryState
> {
  state: PageBootstrapErrorBoundaryState = {
    hasError: false,
  };

  static getDerivedStateFromError(): PageBootstrapErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    this.props.onError?.(error, errorInfo);
  }

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const title = translate('common.bootstrap.errorTitle');
    const body = translate('common.bootstrap.errorBody');
    return (
      <div style={fallbackShellStyle}>
        <div role="alert" style={fallbackPanelStyle}>
          <p style={fallbackTitleStyle}>
            {title === 'common.bootstrap.errorTitle'
              ? catalogs.en.common.bootstrap.errorTitle
              : title}
          </p>
          <p style={fallbackBodyStyle}>
            {body === 'common.bootstrap.errorBody' ? catalogs.en.common.bootstrap.errorBody : body}
          </p>
        </div>
      </div>
    );
  }
}
