/**
 * @component Switch
 * @category UI
 * @status Stable
 * @description A control that allows the user to toggle a setting on or off.
 * @usage Use in forms or settings pages for boolean toggles.
 * @example
 * <div className="flex items-center space-x-2">
 *   <Switch id="airplane-mode" />
 *   <Label htmlFor="airplane-mode">Airplane Mode</Label>
 * </div>
 */
"use client"

import * as React from "react"
import * as SwitchPrimitive from "@radix-ui/react-switch"

import { cn } from "@/utils"

const Switch = React.forwardRef<
  React.ElementRef<typeof SwitchPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof SwitchPrimitive.Root>
>(({ className, ...props }, ref) => (
  <SwitchPrimitive.Root
    className={cn(
      "peer inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-text-faint bg-transparent disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-block data-[state=checked]:bg-block focus-ring interactive-no-scale",
      className
    )}
    {...props}
    ref={ref}
  >
    <SwitchPrimitive.Thumb
      className={cn(
        "pointer-events-none block size-3 rounded-full bg-text-muted transition-transform duration-150 motion-reduce:transition-none data-[state=checked]:translate-x-[19px] data-[state=checked]:bg-block-ink data-[state=unchecked]:translate-x-[3px]"
      )}
    />
  </SwitchPrimitive.Root>
))
Switch.displayName = SwitchPrimitive.Root.displayName

export { Switch } 