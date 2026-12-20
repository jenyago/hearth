export const FIELD =
  "w-full min-w-0 rounded-xl border border-line bg-ink px-3 py-3 text-base text-paper outline-none focus-visible:outline-2 focus-visible:outline-copper";
export const PRIMARY =
  "flex min-h-12 items-center justify-center gap-2 rounded-full bg-copper px-4 text-sm font-medium text-copper-ink";
export const SECONDARY =
  "flex min-h-12 items-center justify-center gap-2 rounded-full border border-line px-4 text-sm font-medium";
export const ICON_BUTTON = "flex size-11 shrink-0 items-center justify-center text-clay";

export function chip(on: boolean): string {
  return `min-h-11 rounded-full px-3 text-sm ${on ? "bg-copper text-copper-ink" : "border border-line text-clay"}`;
}
