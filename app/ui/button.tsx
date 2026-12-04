import { Button as ButtonPrimitive } from "@ui-sdk/react/button";
import type { ComponentProps } from "react";

type Props = ComponentProps<typeof ButtonPrimitive> & {
  variant?: "default" | "outline" | "ghost" | "destructive";
  size?: "default" | "sm" | "icon";
};

export function Button({
  variant = "outline",
  size = "default",
  ...props
}: Props) {
  return <ButtonPrimitive data-variant={variant} data-size={size} {...props} />;
}
