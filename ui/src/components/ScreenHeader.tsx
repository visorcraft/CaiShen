import { memo, type ReactNode } from "react";

export interface ScreenHeaderProps {
  title: string;
  subtitle?: string;
  titleAction?: ReactNode;
  actions?: ReactNode;
}

export const ScreenHeader = memo(function ScreenHeader({
  title,
  subtitle,
  titleAction,
  actions,
}: ScreenHeaderProps) {
  return (
    <div className="screen-header">
      <div>
        {titleAction ? (
          <div className="screen-title-row">
            <h2 className="screen-title">{title}</h2>
            {titleAction}
          </div>
        ) : (
          <h2 className="screen-title">{title}</h2>
        )}
        {subtitle && <p className="screen-subtitle">{subtitle}</p>}
      </div>
      {actions}
    </div>
  );
});
