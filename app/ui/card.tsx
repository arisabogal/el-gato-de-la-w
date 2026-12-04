import type { ComponentProps } from "react";

export function Card({ className, ...props }: ComponentProps<"section">) {
  return (
    <section
      className={className ? `panel ${className}` : "panel"}
      data-slot="card"
      {...props}
    />
  );
}
