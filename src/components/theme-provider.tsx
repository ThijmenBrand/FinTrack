"use client";

import { useEffect } from "react";
import { ThemeProvider as NextThemesProvider, useTheme } from "next-themes";
import { STATUS_BAR_COLOR } from "@/lib/theme-color";

/**
 * Keeps the browser/status-bar colour on the top of the page. The viewport
 * metadata only knows the OS scheme; a user who picked dark (or pink) in the
 * app would otherwise get a light bar over a dark page.
 */
function ThemeColorSync() {
  const { resolvedTheme } = useTheme();
  useEffect(() => {
    const color = STATUS_BAR_COLOR[resolvedTheme as keyof typeof STATUS_BAR_COLOR];
    if (!color) return;
    document
      .querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')
      .forEach((meta) => meta.setAttribute("content", color));
  }, [resolvedTheme]);
  return null;
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  return (
    <NextThemesProvider
      attribute="class"
      defaultTheme="system"
      enableSystem
      themes={["light", "dark", "pink"]}
    >
      <ThemeColorSync />
      {children}
    </NextThemesProvider>
  );
}
