"use client"

import * as React from "react"
import { cn } from "@/lib/utils"
import { CheckIcon } from "lucide-react"
import { Checkbox as CheckboxPrimitive } from "radix-ui"
import { Label } from "./label"

function Checkbox({
  className,
  ...props
}: React.ComponentProps<typeof CheckboxPrimitive.Root>) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      className={cn(
        "peer size-4 shrink-0 rounded-[4px] border border-input shadow-xs transition-shadow outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground dark:bg-input/30 dark:aria-invalid:ring-destructive/40 dark:data-[state=checked]:bg-primary",
        className
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator
        data-slot="checkbox-indicator"
        className="grid place-content-center text-current transition-none"
      >
        <CheckIcon className="size-3.5" />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  )
}

/**
 * Kotak centang + label 44px untuk formulir admin. Kontrak lama (id, label, checked,
 * onChange boolean, aria-*) dipertahankan; primitifnya Checkbox shadcn (Radix).
 */
function CheckboxField({
  id,
  label,
  hint,
  checked,
  onChange,
  disabled,
  invalid,
  describedBy,
}: {
  id: string
  label: React.ReactNode
  hint?: string
  checked: boolean
  onChange: (next: boolean) => void
  disabled?: boolean
  invalid?: boolean
  describedBy?: string
}) {
  const hintId = hint ? `${id}-hint` : undefined
  return (
    <div className="flex min-h-11 items-start gap-3">
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        aria-describedby={[describedBy, hintId].filter(Boolean).join(' ') || undefined}
        onCheckedChange={(value) => onChange(value === true)}
        className="mt-2.5"
      />
      <div className="flex flex-col">
        <Label
          htmlFor={id}
          className={cn("cursor-pointer py-2.5 text-sm font-normal", disabled && "text-muted-foreground")}
        >
          {label}
        </Label>
        {hint && (
          <p id={hintId} className="-mt-1.5 pb-1 text-caption text-muted-foreground">
            {hint}
          </p>
        )}
      </div>
    </div>
  )
}

export { Checkbox, CheckboxField }
