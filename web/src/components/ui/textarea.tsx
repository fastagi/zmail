/**
 * @component Textarea
 * @category UI
 * @status Stable
 * @description A multi-line text input field with support for error states and variants.
 * @usage Use in forms for longer text inputs (e.g., descriptions, comments).
 * @example
 * <Textarea placeholder="Type your message here." errorText="Message is too short." />
 */
import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/utils"
import { FormControlError, useFormControlA11y } from "./form-control"

const textareaVariants = cva(
  "placeholder:text-muted-foreground selection:bg-primary selection:text-primary-foreground flex min-h-[80px] w-full rounded-[10px] px-3 py-2 text-base transition-all disabled:cursor-not-allowed disabled:opacity-50 md:text-sm focus-border resize-none",
  {
    variants: {
      variant: {
        outline: "affect-field border bg-bg-surface placeholder:text-[#b5b5b5] dark:placeholder:text-[#5c5c63]",
        filled: "border border-transparent bg-tray hover:bg-tray-strong focus-visible:bg-bg-surface focus-visible:shadow-field-focus aria-invalid:shadow-[0_0_0_1px_var(--destructive)]",
        /** No edge of its own: for a field that sits inside a box that already draws one. */
        ghost: "border border-transparent bg-transparent",
      },
      error: {
        true: "border-destructive focus-visible:border-destructive text-error placeholder:text-muted-foreground",
      }
    },
    defaultVariants: {
      variant: "outline",
    },
  }
)

export interface TextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement>,
    VariantProps<typeof textareaVariants> {
  error?: boolean
  errorText?: React.ReactNode
  root?: boolean
}

const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({
    className,
    variant,
    error,
    errorText,
    root,
    id,
    "aria-describedby": ariaDescribedBy,
    "aria-invalid": ariaInvalid,
    ...props
  }, ref) => {
    const controlA11y = useFormControlA11y({
      id,
      error,
      errorText,
      ariaDescribedBy,
      ariaInvalid,
    })

    const textareaNode = (
      <textarea
        id={id}
        data-slot="textarea"
        aria-describedby={controlA11y.ariaDescribedBy}
        aria-invalid={controlA11y.ariaInvalid}
        className={cn(textareaVariants({
          variant,
          error: controlA11y.isInvalid,
          className,
        }))}
        ref={ref}
        {...props}
      />
    )

    if (root || errorText) {
      return (
        <div className="flex flex-col gap-0.5 w-full">
          {textareaNode}
          {errorText && (
            <FormControlError id={controlA11y.errorId}>
              {errorText}
            </FormControlError>
          )}
        </div>
      )
    }

    return textareaNode
  }
)
Textarea.displayName = "Textarea"

export { Textarea }
