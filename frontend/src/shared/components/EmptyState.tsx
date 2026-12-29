import React from "react";

export function EmptyState({
  icon,
  title,
  description,
}: {
  icon?: React.ReactNode;
  title: string;
  description?: string;
}) {
  return (
    <div className="clz-empty-state">
      {icon ? <div style={{ marginBottom: "0.5rem" }}>{icon}</div> : null}
      <strong style={{ display: "block", color: "var(--text-primary)" }}>{title}</strong>
      {description ? <p className="clz-muted" style={{ margin: "0.25rem 0 0" }}>{description}</p> : null}
    </div>
  );
}
