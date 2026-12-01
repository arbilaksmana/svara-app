import * as React from "react"
import { cn } from "@/lib/utils"

function Radio({ className, type: _type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      {...props}
      type="radio"
      data-slot="radio"
      className={cn(
        "size-5 shrink-0 rounded-full accent-action outline-none transition-shadow focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:accent-destructive",
        className
      )}
    />
  )
}

export { Radio }
