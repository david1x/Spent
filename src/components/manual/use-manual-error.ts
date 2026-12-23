import { useTranslations } from "next-intl";
import { errorCode } from "@/lib/api";

/** A translated message for a manual-entry change the server turned down. */
export function useManualError(): (err: unknown) => string {
  const t = useTranslations("manual.errors");
  return (err) => {
    const code = errorCode(err);
    return code && t.has(code as "generic") ? t(code as "generic") : t("generic");
  };
}
