import { Moon, Sun } from "lucide-react";
import { useTheme } from "@/shared/theme/ThemeContext";

export function ThemeToggleButton() {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === "dark";

  return (
    <button
      type="button"
      className="clz-btn clz-btn-ghost"
      aria-pressed={isDark}
      aria-label={
        isDark
          ? "Tema atual: Escuro. Clique para alternar para claro"
          : "Tema atual: Claro. Clique para alternar para escuro"
      }
      title={isDark ? "Tema atual: Escuro" : "Tema atual: Claro"}
      onClick={toggleTheme}
    >
      {isDark ? <Moon size={16} aria-hidden="true" /> : <Sun size={16} aria-hidden="true" />}
      <span>{isDark ? "Escuro" : "Claro"}</span>
    </button>
  );
}
