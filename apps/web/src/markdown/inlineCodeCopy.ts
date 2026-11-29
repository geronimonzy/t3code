export function canCopyInlineCode(marked: boolean, interactive: boolean, selected: boolean) {
  return marked && !interactive && !selected;
}
