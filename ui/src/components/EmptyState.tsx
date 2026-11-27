import { memo } from "react";

export interface EmptyStateProps {
  message: string;
  testId?: string;
  compact?: boolean;
}

export const EmptyState = memo(function EmptyState({
  message,
  testId,
  compact = false,
}: EmptyStateProps) {
  return (
    <div
      className={compact ? "empty-state empty-state--compact" : "empty-state"}
      data-testid={testId}
    >
      {message}
    </div>
  );
});
