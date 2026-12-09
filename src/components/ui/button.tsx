import { Slot } from "@radix-ui/react-slot";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export function Button({
  className,
  asChild = false,
  type = "button",
  ...props
}: ComponentProps<"button"> & { asChild?: boolean }) {
  const Component = asChild ? Slot : "button";
  return (
    <Component
      data-slot="button"
      type={asChild ? undefined : type}
      className={cn(
        "inline-flex items-center justify-center disabled:pointer-events-none",
        className,
      )}
      {...props}
    />
  );
}
