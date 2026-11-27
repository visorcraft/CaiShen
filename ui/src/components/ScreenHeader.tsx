import { memo, type ReactNode } from "react";

export interface ScreenHeaderProps {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}

export const ScreenHeader = memo(function ScreenHeader({
  title,
  subtitle,
  actions,
}: ScreenHeaderProps) {
  return (
    <div className="screen-header">
      <div>
        <h2 className="screen-title">{title}</h2>
        {subtitle && <p className="screen-subtitle">{subtitle}</p>}
      </div>
      {actions}
    </div>
  );
});
