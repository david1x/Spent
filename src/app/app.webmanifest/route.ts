import type { MetadataRoute } from "next";
import { getTranslations } from "next-intl/server";
import { defaultLocale, dirFor, isLocale } from "@/i18n/routing";

/**
 * What a phone needs to install Spent as an app. A route instead of
 * app/manifest.ts because browsers fetch a manifest without cookies, so the
 * layout passes the language in the address.
 */
export async function GET(request: Request) {
  const asked = new URL(request.url).searchParams.get("lang") ?? "";
  const locale = isLocale(asked) ? asked : defaultLocale;
  const t = await getTranslations({ locale, namespace: "app" });
  const manifest: MetadataRoute.Manifest = {
    id: "/",
    name: "Spent",
    short_name: "Spent",
    description: t("description"),
    lang: locale,
    dir: dirFor(locale),
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#f5f7f9",
    theme_color: "#f5f7f9",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      {
        name: t("addShortcut"),
        url: "/?add=1",
        icons: [{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
      },
    ],
  };
  return new Response(JSON.stringify(manifest), {
    headers: { "Content-Type": "application/manifest+json", "Cache-Control": "public, max-age=3600" },
  });
}
