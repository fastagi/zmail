/**
 * @component Badge
 * @category UI
 * @status Stable
 * @description Displays a small badge or label for status, counts, or categories.
 * @usage Use for hairline status indicators or numeric counts.
 * @example
 * <Badge variant="outline">New</Badge>
 */
import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/utils"

const badgeVariants = cva(
  "inline-flex items-center justify-center rounded-sm border px-1.5 py-px text-[11.5px] leading-[17px] font-medium w-fit whitespace-nowrap shrink-0 [&>svg]:size-3 gap-1 [&>svg]:pointer-events-none focus-ring transition-[color,box-shadow] overflow-hidden",
  {
    variants: {
      variant: {
        default:
          "border-block bg-block text-block-ink [a&]:hover:bg-block/90",
        secondary:
          "border-border-main text-text-subtle [a&]:hover:bg-row-hover",
        destructive:
          "border-transparent bg-destructive text-text-on-brand [a&]:hover:bg-destructive/90",
        outline:
          "border-border-strong text-text-main [a&]:hover:bg-row-hover",
        success:
          "border-success/35 text-success",
        warning:
          "border-warning/35 text-warning",
        info:
          "border-info/35 text-info",
        danger:
          "border-error/35 text-error",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function Badge({
  className,
  variant,
  asChild = false,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "span"

  return (
    <Comp
      data-slot="badge"
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  )
}

export { Badge, badgeVariants }
