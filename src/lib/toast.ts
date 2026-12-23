"use client";

import type { CSSProperties, ReactNode } from "react";
import { toast as sonner, type ExternalToast } from "sonner";
import { readStored, useStored, writeStored } from "./stored";

/**
 * Every notification in the app goes through here, so they all leave on
 * their own after the time chosen in Settings > Appearance, with a bar that
 * runs down until they do (the bar is styled in globals.css). There is no
 * close button: pointing at a toast holds it, dragging it aside closes it.
 */

const KEY = "spent.toastSeconds";
export const DEFAULT_TOAST_SECONDS = 5;
export const MIN_TOAST_SECONDS = 2;
export const MAX_TOAST_SECONDS = 20;

/** Something to read closely, or a button to reach, gets twice the time. */
const SLOW_FACTOR = 2;

function parseSeconds(raw: string): number | null {
  const n = Number(raw);
  return Number.isFinite(n) && n >= MIN_TOAST_SECONDS && n <= MAX_TOAST_SECONDS ? n : null;
}

export function useToastSeconds(): number {
  return useStored(KEY, parseSeconds, DEFAULT_TOAST_SECONDS);
}

export function setToastSeconds(seconds: number): void {
  writeStored(KEY, String(seconds));
}

/** The time isn't a choice at the call site; it's the user's. */
type ToastOptions = Omit<ExternalToast, "duration" | "closeButton">;

function timed(options: ToastOptions | undefined, slow: boolean): ExternalToast {
  const seconds = parseSeconds(readStored(KEY) ?? "") ?? DEFAULT_TOAST_SECONDS;
  const duration = seconds * 1000 * (slow || options?.action ? SLOW_FACTOR : 1);
  return {
    ...options,
    duration,
    style: { ...options?.style, "--toast-time": `${duration}ms` } as CSSProperties,
  };
}

export const toast = Object.assign(
  (message: ReactNode, options?: ToastOptions) => sonner(message, timed(options, false)),
  {
    message: (message: ReactNode, options?: ToastOptions) => sonner.message(message, timed(options, false)),
    success: (message: ReactNode, options?: ToastOptions) => sonner.success(message, timed(options, false)),
    info: (message: ReactNode, options?: ToastOptions) => sonner.info(message, timed(options, false)),
    warning: (message: ReactNode, options?: ToastOptions) => sonner.warning(message, timed(options, true)),
    error: (message: ReactNode, options?: ToastOptions) => sonner.error(message, timed(options, true)),
    dismiss: sonner.dismiss,
  }
);
