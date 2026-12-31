/**
 * @component LanguageSwitcher
 * @category Common
 * @status Stable
 * @description A dropdown menu for switching application language/locale.
 * @usage Place in the application header or settings for global language control.
 * @example
 * <LanguageSwitcher />
 */
'use client';

import * as React from "react";
import { Globe, Check } from "lucide-react";
import { useLocale } from "@/hooks/use-locale";
import { locales, localeNames, isLocaleSwitcherEnabled } from "@/i18n";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { cn } from "@/utils";

export function LanguageSwitcher() {
  const { locale, setLocale, isPending } = useLocale();
  const t = useT();

  if (!isLocaleSwitcherEnabled) {
    return null;
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button 
          variant="ghost" 
          isIcon
          noScale
          className="size-9"
          disabled={isPending}
        >
          <Globe className={cn("size-4.5 text-text-muted transition-transform duration-300", isPending && "animate-spin")} />
          <span className="sr-only">{t('common.toggleLanguage')}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-40">
        <div className="label-mono px-2 py-1.5 text-text-muted">
          {t('common.selectLanguage')}
        </div>
        {locales.map((loc) => (
          <DropdownMenuItem
            key={loc}
            onClick={() => setLocale(loc)}
            className={cn(
              "justify-between",
              locale === loc ? "font-medium" : "text-text-subtle"
            )}
          >
            <span>{localeNames[loc]}</span>
            {locale === loc && <Check className="h-4 w-4" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
