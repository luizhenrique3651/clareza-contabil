export function SkeletonBlock({
  height = "1.25rem",
  width = "100%",
  lines = 1,
}: {
  height?: string;
  width?: string;
  lines?: number;
}) {
  if (lines <= 1) {
    return <div className="clz-skeleton" style={{ height, width }} aria-hidden="true" />;
  }

  return (
    <div style={{ display: "grid", gap: "0.6rem" }} aria-hidden="true">
      {Array.from({ length: lines }, (_, index) => (
        <div
          key={index}
          className="clz-skeleton"
          style={{
            height,
            width: index === lines - 1 ? "72%" : width,
          }}
        />
      ))}
    </div>
  );
}
