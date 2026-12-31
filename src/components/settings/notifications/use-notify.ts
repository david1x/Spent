"use client";

import { useCallback } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { NotifyError, sendTestNotification } from "@/lib/api";
import type { NotifySettings } from "@/lib/notify-types";
import { toast } from "@/lib/toast";

export const NOTIFY_QUERY = ["notifications"];

/** Every change answers with the whole settings, so the page shows what the server has. */
export function useSaveNotify() {
  const queryClient = useQueryClient();
  return useCallback((next: NotifySettings) => queryClient.setQueryData(NOTIFY_QUERY, next), [queryClient]);
}

export function useNotifyErrorText(): (err: unknown) => string {
  const t = useTranslations("settings.notifications.error");
  return useCallback((err) => t((err instanceof NotifyError && err.code) || "generic"), [t]);
}

export function useSendTest() {
  const t = useTranslations("settings.notifications");
  const errorText = useNotifyErrorText();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: sendTestNotification,
    onSuccess: () => toast.success(t("testSent")),
    onError: (err) => toast.error(errorText(err)),
    // A device or webhook that no longer exists is dropped by the attempt.
    onSettled: () => queryClient.invalidateQueries({ queryKey: NOTIFY_QUERY }),
  });
}
