import type { ReactNode } from "react";
import { HelpTip, type HelpTopic } from "@/components/ui/help-tip";

interface SectionShellProps {
  title: string;
  description?: string;
  children: ReactNode;
}

export function SectionShell({
  title,
  description,
  children,
}: SectionShellProps) {
  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold tracking-tight">{title}</h2>
        {description && (
          <p className="mt-1 text-sm text-muted-foreground">{description}</p>
        )}
      </div>
      <div className="space-y-4">{children}</div>
    </div>
  );
}

interface SettingCardProps {
  title?: string;
  /** Explains the card, from a question mark next to its title. */
  help?: HelpTopic;
  description?: string;
  children: ReactNode;
}

export function SettingCard({
  title,
  help,
  description,
  children,
}: SettingCardProps) {
  return (
    <div className="rounded-2xl border border-border bg-card p-6">
      {(title || description) && (
        <div className="mb-4">
          {title && (
            <div className="flex items-center gap-1.5">
              <h3 className="font-medium">{title}</h3>
              {help && <HelpTip topic={help} />}
            </div>
          )}
          {description && (
            <p className="mt-1 text-sm text-muted-foreground">{description}</p>
          )}
        </div>
      )}
      {children}
    </div>
  );
}
