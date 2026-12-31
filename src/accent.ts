// Named palette entries resolve to the same hues NextTodo uses for folder icons.
// A custom hex colour passes through; an unset colour keeps the host accent.
export const GOAL_ACCENTS: Record<string, string> = {
  red: "#e5484d", orange: "#f08c3a", amber: "#e8a220", yellow: "#d9b420",
  lime: "#7cb342", green: "#2e9e6b", teal: "#159e94", cyan: "#1a9bb8",
  blue: "#3b6fd4", indigo: "#5b5bd6", purple: "#8b5cf6", pink: "#d94f8a",
  brown: "#a06a48", gray: "#7d8694",
};

export function goalAccent(goal: { color: string | null } | undefined) {
  const color = goal?.color;
  if (!color) return "";
  return color.startsWith("#") ? color : GOAL_ACCENTS[color] ?? "";
}
