import type { Metadata, Viewport } from "next";
import Script from "next/script";
import "./globals.css";
import { ThemeProvider } from "@/components/theme-provider";
import { QueryProvider } from "@/components/query-provider";
import { PasskeySetupScreen } from "@/components/passkey-setup-screen";
import { I18nProvider } from "@/lib/i18n/client";
import { getI18n, getLocale } from "@/lib/i18n/server";
import { STARTUP_IMAGES } from "@/lib/splash-screens";
import { STATUS_BAR_COLOR } from "@/lib/theme-color";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return {
    title: t("nav.appName"),
    description: t("meta.description"),
    manifest: "/manifest.json",
    icons: {
      icon: [
        { url: "/icons/icon-192x192.png", sizes: "192x192", type: "image/png" },
        { url: "/icons/icon-512x512.png", sizes: "512x512", type: "image/png" },
      ],
      apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
    },
    appleWebApp: {
      capable: true,
      statusBarStyle: "default",
      title: t("nav.appShortName"),
      startupImage: STARTUP_IMAGES,
    },
    other: {
      // `capable` above only emits the unprefixed name, and iOS ignores launch
      // images without this one.
      "apple-mobile-web-app-capable": "yes",
    },
  };
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
  // The status bar takes the colour of the top of the page, so the installed app reads as
  // one surface instead of a pale strip over a blue page. ThemeColorSync
  // corrects it when the in-app theme differs from the OS one.
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: STATUS_BAR_COLOR.light },
    { media: "(prefers-color-scheme: dark)", color: STATUS_BAR_COLOR.dark },
  ],
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const locale = await getLocale();

  return (
    <html lang={locale} suppressHydrationWarning>
      <body className="font-sans antialiased">
        <I18nProvider locale={locale}>
          <ThemeProvider>
            <QueryProvider>
              <PasskeySetupScreen />
              {children}
            </QueryProvider>
          </ThemeProvider>
        </I18nProvider>
        <Script id="sw-register" strategy="afterInteractive">
          {`if ('serviceWorker' in navigator) {
            if (${JSON.stringify(process.env.NODE_ENV === "production")}) {
              navigator.serviceWorker.register('/sw.js');
            } else {
              navigator.serviceWorker.getRegistrations().then(function (rs) { rs.forEach(function (r) { r.unregister(); }); });
              if (window.caches) { caches.keys().then(function (ks) { ks.forEach(function (k) { caches.delete(k); }); }); }
            }
          }`}
        </Script>
      </body>
    </html>
  );
}
