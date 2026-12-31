/**
 * @component Checkbox
 * @category UI
 * @status Stable
 * @description A control that allows the user to select one or more options from a set.
 * @usage Use in forms for boolean inputs or multiple choice selections.
 * @example
 * <Checkbox id="terms" label="Accept terms" />
 */
"use client"

import * as React from "react"
import * as CheckboxPrimitive from "@radix-ui/react-checkbox"
import { Check } from "lucide-react"

import { cn } from "@/utils"

const Checkbox = React.forwardRef<
  React.ElementRef<typeof CheckboxPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof CheckboxPrimitive.Root>
>(({ className, ...props }, ref) => (
  <CheckboxPrimitive.Root
    ref={ref}
    className={cn(
      "peer h-4 w-4 shrink-0 rounded-xs border border-text-faint bg-bg-surface disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-block data-[state=checked]:bg-block data-[state=checked]:text-block-ink focus-ring interactive",
      className
    )}
    {...props}
  >
    <CheckboxPrimitive.Indicator
      className={cn("flex items-center justify-center text-current")}
    >
      <Check className="size-3.5" />
    </CheckboxPrimitive.Indicator>
  </CheckboxPrimitive.Root>
))
Checkbox.displayName = CheckboxPrimitive.Root.displayName

export { Checkbox }
