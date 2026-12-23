"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ArrowLeft, ArrowRight, CalendarCheck, HandCoins, Landmark, Scale, WalletCards, type LucideIcon } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useStored, writeStored } from "@/lib/stored";
import { cn } from "@/lib/utils";

const KEY = "spent.welcome.done";
const DELAY_MS = 700;
const parseDone = (): boolean => true;

/** True once the welcome window was read or closed in this browser. */
export function useWelcomeDone(): boolean {
  return useStored(KEY, parseDone, false);
}

const STEPS: { key: "hello" | "money" | "align" | "budgets" | "routine"; Icon: LucideIcon }[] = [
  { key: "hello", Icon: HandCoins },
  { key: "money", Icon: Landmark },
  { key: "align", Icon: Scale },
  { key: "budgets", Icon: WalletCards },
  { key: "routine", Icon: CalendarCheck },
];

/** Five short screens on the best way to use the app, once per browser. The full guide is at /guide. */
export function WelcomeGuide() {
  const t = useTranslations("guide.welcome");
  const done = useWelcomeDone();
  const [ready, setReady] = useState(false);
  const [step, setStep] = useState(0);

  useEffect(() => {
    const id = setTimeout(() => setReady(true), DELAY_MS);
    return () => clearTimeout(id);
  }, []);

  const finish = () => writeStored(KEY, "1");
  const { key, Icon } = STEPS[step];
  const last = step === STEPS.length - 1;

  return (
    <Dialog open={ready && !done} onOpenChange={(open) => !open && finish()}>
      <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-lg">
        <div className="grid h-40 place-items-center bg-primary/10" aria-hidden>
          <span key={key} className="grid size-20 animate-in place-items-center rounded-3xl bg-card text-primary shadow-sm duration-300 zoom-in-90 fade-in-0">
            <Icon className="size-9" strokeWidth={1.6} />
          </span>
        </div>
        <div className="p-6">
          <p className="text-xs font-medium text-muted-foreground tabular-nums">
            {t("step", { current: step + 1, total: STEPS.length })}
          </p>
          {/* A fixed room for the text, so the buttons don't jump between steps. */}
          <div className="min-h-36 sm:min-h-32">
            <DialogTitle className="mt-1 text-xl font-semibold text-balance">{t(`${key}.title`)}</DialogTitle>
            <DialogDescription className="mt-2 text-[14.5px] leading-relaxed text-pretty">{t(`${key}.body`)}</DialogDescription>
          </div>
          <div className="mt-4 flex items-center justify-between gap-3">
            <div className="flex gap-1.5" aria-hidden>
              {STEPS.map((s, i) => (
                <span key={s.key} className={cn("h-1.5 rounded-full transition-all", i === step ? "w-5 bg-primary" : "w-1.5 bg-muted-foreground/30")} />
              ))}
            </div>
            <div className="flex items-center gap-2">
              {step > 0 ? (
                <Button variant="ghost" onClick={() => setStep(step - 1)}>
                  <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
                  {t("back")}
                </Button>
              ) : (
                <Button variant="ghost" onClick={finish}>
                  {t("skip")}
                </Button>
              )}
              {last ? (
                <Link href="/guide" onClick={finish} className={buttonVariants()}>
                  {t("open")}
                </Link>
              ) : (
                <Button onClick={() => setStep(step + 1)}>
                  {t("next")}
                  <ArrowRight className="size-4 rtl:rotate-180" aria-hidden />
                </Button>
              )}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
