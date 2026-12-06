export default function LoadingSkeleton() {
  return <main className="viewport-scroll" aria-busy="true" aria-label="Loading workspace" style={{ padding: "32px 24px", boxSizing: "border-box", background: "#212121", color: "#ddd" }}>
    <h1 style={{ fontSize: 22 }}>Life’s Assistant</h1><p role="status">Loading your workspace…</p>
    {[80, 95, 65].map(width => <div key={width} aria-hidden="true" style={{ height: 40, maxWidth: 620, width: `${width}%`, marginTop: 18, borderRadius: 12, background: "#333" }} />)}
  </main>;
}
