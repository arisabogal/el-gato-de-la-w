"use client";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select";
import { Check, ChevronDown } from "lucide-react";
import type { ReactNode } from "react";

export type SelectOption<Value extends string> = {
  value: Value;
  label: string;
  icon?: ReactNode;
};

export function SelectField<Value extends string>({
  label,
  value,
  options,
  onChange,
  className,
  align = "start",
}: {
  label: string;
  value: Value;
  options: SelectOption<Value>[];
  onChange: (value: Value) => void;
  className?: string;
  align?: "start" | "end";
}) {
  return (
    <Select
      value={value}
      items={options}
      onValueChange={(next) => {
        if (next !== null) onChange(next);
      }}
    >
      <SelectTrigger aria-label={label} className={className}>
        {options.find((option) => option.value === value)?.icon}
        <SelectValue />
        <ChevronDown size={14} aria-hidden="true" />
      </SelectTrigger>
      <SelectContent
        className="ui-popup ui-select-content"
        align={align}
        sideOffset={5}
      >
        {options.map(({ value, label, icon }) => (
          <SelectItem key={value} value={value} className="ui-popup-item">
            {icon}
            <span>{label}</span>
            <SelectItemIndicator>
              <Check size={14} aria-hidden="true" />
            </SelectItemIndicator>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
