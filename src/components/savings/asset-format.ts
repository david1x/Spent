import {
  Bitcoin,
  Briefcase,
  GraduationCap,
  Landmark,
  LifeBuoy,
  Lock,
  PiggyBank,
  Sprout,
  TrendingUp,
  type LucideIcon,
} from "lucide-react";
import type { Locale } from "@/i18n/routing";
import type { AssetPurpose, AssetType } from "@/lib/assets-types";
import { bcpFor, formatWhole, parseLocalDate } from "@/components/home/home-format";

export const ASSET_ICONS: Record<AssetType, LucideIcon> = {
  savings: PiggyBank,
  deposit: Lock,
  emergency: LifeBuoy,
  brokerage: TrendingUp,
  hishtalmut: GraduationCap,
  gemel: Sprout,
  pension: Landmark,
  crypto: Bitcoin,
  other: Briefcase,
};

export const PURPOSE_COLOR: Record<AssetPurpose, string> = {
  savings: "var(--money-savings)",
  investment: "var(--money-invested)",
};

/** "+₪1,200" or "−₪300". Wrap in <bdi dir="ltr">. */
export function signed(amount: number, locale: Locale): string {
  const whole = Math.round(amount);
  return `${whole > 0 ? "+" : whole < 0 ? "−" : ""}${formatWhole(amount, locale)}`;
}

/** Same without the plus. */
export function whole(amount: number, locale: Locale): string {
  return `${Math.round(amount) < 0 ? "−" : ""}${formatWhole(amount, locale)}`;
}

export function dayText(day: string, locale: Locale): string {
  return parseLocalDate(day).toLocaleDateString(bcpFor(locale), { day: "numeric", month: "short", year: "numeric" });
}

export function monthText(day: string, locale: Locale): string {
  return parseLocalDate(day).toLocaleDateString(bcpFor(locale), { month: "long", year: "numeric" });
}
