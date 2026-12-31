import type { Metadata, Viewport } from "next";
import { Inter, Fraunces, Geist_Mono, Rubik } from "next/font/google";
import { cookies } from "next/headers";
import { getLocale, getMessages } from "next-intl/server";
import { I18nProvider } from "@/i18n/client-provider";
import { ThemeProvider } from "@/components/theme-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";
import { QueryProvider } from "@/components/query-provider";
import { ChoicesProvider } from "@/components/choices-provider";
import { getChoices } from "@/server/db/queries/choices";
import { AccessProvider, type ClientAccess } from "@/components/access-provider";
import { accessFor, isAuthEnabled, ownerName, SESSION_COOKIE } from "@/server/auth";
import { dirFor, isLocale, defaultLocale } from "@/i18n/routing";
import "./globals.css";

// The generated fallbacks are resized Arial, which has Hebrew letters and
// would win over the Hebrew font below, so they're off.
const inter = Inter({
  variable: "--font-sans",
  subsets: ["latin"],
  adjustFontFallback: false,
});

const fraunces = Fraunces({
  variable: "--font-serif",
  subsets: ["latin"],
  display: "swap",
  adjustFontFallback: false,
});

const rubik = Rubik({
  variable: "--font-hebrew",
  subsets: ["hebrew", "latin"],
  adjustFontFallback: false,
});

const geistMono = Geist_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
});

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: "Spent",
    description: "Personal finance tracker with AI-powered categorization",
    manifest: `/app.webmanifest?lang=${await getLocale()}`,
    appleWebApp: { title: "Spent" },
  };
}

export const viewport: Viewport = {
  // The page background, so the phone's status bar blends in.
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f5f7f9" },
    { media: "(prefers-color-scheme: dark)", color: "#0e1116" },
  ],
  // Lets the tab bar sit above the phone's home indicator.
  viewportFit: "cover",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const rawLocale = await getLocale();
  const locale = isLocale(rawLocale) ? rawLocale : defaultLocale;
  const messages = await getMessages();
  const dir = dirFor(locale);
  const access = accessFor((await cookies()).get(SESSION_COOKIE)?.value);
  const clientAccess: ClientAccess = {
    role: access?.role ?? "owner",
    username: access?.username ?? null,
    ownerName: ownerName(),
    signInOn: isAuthEnabled(),
  };
  return (
    <html
      lang={locale}
      dir={dir}
      className={`${inter.variable} ${fraunces.variable} ${geistMono.variable} ${rubik.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <body className="min-h-full flex flex-col">
        <I18nProvider locale={locale} messages={messages as Record<string, unknown>}>
          <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
            <AccessProvider value={clientAccess}>
              <ChoicesProvider value={access ? getChoices(access) : null}>
                <QueryProvider>
                  <TooltipProvider>
                    {children}
                    <Toaster />
                  </TooltipProvider>
                </QueryProvider>
              </ChoicesProvider>
            </AccessProvider>
          </ThemeProvider>
        </I18nProvider>
      </body>
    </html>
  );
}
