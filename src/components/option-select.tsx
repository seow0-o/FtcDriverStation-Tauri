import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { cn } from "@/lib/utils"

export type Option = { value: string; label: string; group?: string }

const NONE = "__none__"

/** shadcn Select over a flat option list; "" means nothing selected. */
export function OptionSelect({
  value,
  onChange,
  options,
  placeholder,
  disabled,
  className,
  size = "default",
}: {
  value: string
  onChange: (value: string) => void
  options: Option[]
  /** label for the empty choice; omit to make a choice required */
  placeholder?: string
  disabled?: boolean
  className?: string
  size?: "sm" | "default"
}) {
  const items = [
    ...(placeholder !== undefined ? [{ value: NONE, label: placeholder }] : []),
    ...options.map((o) => ({ value: o.value || NONE, label: o.label })),
  ]

  const groups: { name: string; options: Option[] }[] = []
  for (const option of options) {
    const name = option.group ?? ""
    let group = groups.find((g) => g.name === name)
    if (!group) groups.push((group = { name, options: [] }))
    group.options.push(option)
  }

  return (
    <Select
      items={items}
      value={value || NONE}
      onValueChange={(v) => onChange(v == null || v === NONE ? "" : String(v))}
      disabled={disabled}
    >
      <SelectTrigger className={cn("w-full", className)} size={size}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {placeholder !== undefined && <SelectItem value={NONE}>{placeholder}</SelectItem>}
        {groups.map((group, i) => (
          <SelectGroup key={group.name || i}>
            {(i > 0 || placeholder !== undefined) && group.name && <SelectSeparator />}
            {group.name && <SelectLabel>{group.name}</SelectLabel>}
            {group.options.map((o) => (
              <SelectItem key={o.value} value={o.value || NONE}>
                {o.label}
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  )
}
