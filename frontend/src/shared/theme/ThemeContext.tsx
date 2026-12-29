import React, { createContext, useCallback, useContext, useEffect, useState } from "react";

export type ThemeMode = "light" | "dark";

const THEME_STORAGE_KEY = "clareza.ui.theme.v1";

function isThemeMode(value: unknown): value is ThemeMode {
  return value === "light" || value === "dark";
}

function detectPreferredTheme(): ThemeMode {
  try {
    if (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches
    ) {
      return "dark";
    }
  } catch {
    // Fallback seguro para light
  }
  return "light";
}

export const safeThemeStorage = {
  read(): ThemeMode | null {
    try {
      const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
      return isThemeMode(raw) ? raw : null;
    } catch {
      return null;
    }
  },
  write(theme: ThemeMode): void {
    try {
      if (!isThemeMode(theme)) return;
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignora indisponibilidade de storage no navegador
    }
  },
};

export function applyInitialTheme(): ThemeMode {
  const initial = safeThemeStorage.read() ?? detectPreferredTheme();
  if (typeof document !== "undefined") {
    document.documentElement.dataset.theme = initial;
    document.documentElement.style.colorScheme = initial;
  }
  return initial;
}

interface ThemeContextValue {
  theme: ThemeMode;
  setTheme: (next: ThemeMode) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>(
    () => safeThemeStorage.read() ?? detectPreferredTheme(),
  );

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
  }, [theme]);

  const setTheme = useCallback((next: ThemeMode) => {
    if (!isThemeMode(next)) return;
    safeThemeStorage.write(next);
    setThemeState(next);
  }, []);

  const toggleTheme = useCallback(() => {
    const next: ThemeMode = theme === "light" ? "dark" : "light";
    safeThemeStorage.write(next);
    setThemeState(next);
  }, [theme]);

  return (
    <ThemeContext.Provider value={{ theme, setTheme, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useTheme deve ser utilizado dentro de ThemeProvider.");
  }
  return ctx;
}
