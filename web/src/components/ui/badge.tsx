/**
 * @component Badge
 * @category UI
 * @status Stable
 * @description Displays a small badge or label for status, counts, or categories.
 * @usage Use for pill-like status indicators or numeric counts.
 * @example
 * <Badge variant="outline">New</Badge>
 */
import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/utils"

const badgeVariants = cva(
  "inline-flex items-center justify-center rounded-full border px-2 py-0.5 text-[11.5px] font-medium w-fit whitespace-nowrap shrink-0 [&>svg]:size-3 gap-1 [&>svg]:pointer-events-none focus-ring transition-[color,box-shadow] overflow-hidden",
  {
    variants: {
      variant: {
        default:
          "border-transparent bg-primary text-primary-foreground [a&]:hover:bg-primary/90",
        secondary:
          "border-transparent bg-tray text-text-subtle [a&]:hover:bg-tray-strong",
        destructive:
          "border-transparent bg-destructive text-white [a&]:hover:bg-destructive/90 focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40 dark:bg-destructive/60",
        outline:
          "border-transparent text-foreground shadow-[0_0_0_1px_var(--edge-field)] [a&]:hover:bg-tray",
        success:
          "border-transparent bg-[#E8F5EC] text-[#17633A] dark:bg-[#17633A]/35 dark:text-[#B7E3C7]",
        warning:
          "border-transparent bg-[#FFF3DC] text-[#7A4B00] dark:bg-[#7A4B00]/35 dark:text-[#F5D9A6]",
        info:
          "border-transparent bg-[#E9F0FC] text-[#1F4B99] dark:bg-[#1F4B99]/35 dark:text-[#BCD1F5]",
        danger:
          "border-transparent bg-[#FCEBEA] text-[#A32018] dark:bg-[#A32018]/35 dark:text-[#F5BFBA]",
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
