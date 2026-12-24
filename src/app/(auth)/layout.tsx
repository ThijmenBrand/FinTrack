export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Every auth page renders inside AuthShell, which owns its own full-height
  // layout; the page background (aurora included) comes from <body>.
  return children;
}
