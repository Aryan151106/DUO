import React, { useEffect, useState, useMemo } from 'react';
import { useAuthStore } from './store';
import { updateProfile } from './firestore';
import { ThemeContext, PRESET_THEMES, applyThemeVariables, type ThemeName, type ThemeMode, type ThemeColors, type ResolvedMode } from './theme';

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const currentUser = useAuthStore((s) => s.currentUser);
  const setCurrentUser = useAuthStore((s) => s.setCurrentUser);

  // Read saved state or defaults
  const [theme, setThemeState] = useState<ThemeName>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('duo_theme') as ThemeName;
      if (saved && (saved in PRESET_THEMES || saved === 'custom')) return saved;
    }
    return 'hazard';
  });

  const [mode, setModeState] = useState<ThemeMode>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('duo_mode') as ThemeMode;
      if (saved === 'light' || saved === 'dark' || saved === 'auto') return saved;
    }
    return 'auto';
  });

  const [customColorsLight, setCustomColorsLight] = useState<Partial<ThemeColors>>(() => {
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem('duo_custom_light');
        if (raw) return JSON.parse(raw);
      } catch {}
    }
    return {};
  });

  const [customColorsDark, setCustomColorsDark] = useState<Partial<ThemeColors>>(() => {
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem('duo_custom_dark');
        if (raw) return JSON.parse(raw);
      } catch {}
    }
    return {};
  });

  // Track system mode
  const [systemMode, setSystemMode] = useState<ResolvedMode>(() => {
    if (typeof window !== 'undefined' && window.matchMedia) {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    return 'light';
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (e: MediaQueryListEvent) => {
      setSystemMode(e.matches ? 'dark' : 'light');
    };
    media.addEventListener('change', handler);
    return () => media.removeEventListener('change', handler);
  }, []);

  const resolvedMode: ResolvedMode = mode === 'auto' ? systemMode : mode;

  const [previousTheme, setPreviousTheme] = useState(currentUser.theme);
  if (previousTheme !== currentUser.theme) {
    setPreviousTheme(currentUser.theme);
    if (currentUser.theme && (currentUser.theme in PRESET_THEMES || currentUser.theme === 'custom')) {
      setThemeState(currentUser.theme);
    }
  }
  useEffect(() => { localStorage.setItem('duo_theme', theme); }, [theme]);

  // Compute active colors: presets take authoritative precedence unless theme is 'custom'
  const currentColors = useMemo<ThemeColors>(() => {
    const basePreset = PRESET_THEMES[theme === 'custom' ? 'hazard' : theme] || PRESET_THEMES['hazard'];
    const base = resolvedMode === 'dark' ? basePreset.dark : basePreset.light;
    const custom = resolvedMode === 'dark' ? customColorsDark : customColorsLight;

    if (theme === 'custom') {
      return {
        ...base,
        ...custom,
      };
    }

    return base;
  }, [theme, resolvedMode, customColorsLight, customColorsDark]);

  // Apply CSS variables on change
  useEffect(() => {
    applyThemeVariables(currentColors, theme, resolvedMode);
  }, [currentColors, theme, resolvedMode]);

  // Set theme handler
  const setTheme = (newTheme: ThemeName) => {
    setThemeState(newTheme);
    localStorage.setItem('duo_theme', newTheme);

    // Save to user profile in Zustand & Firestore
    setCurrentUser({ theme: newTheme as any });
    if (currentUser?.id && !useAuthStore.getState().isDemoMode) {
      updateProfile(currentUser.id, { theme: newTheme }).catch(() => {});
    }
  };

  // Set mode handler
  const setMode = (newMode: ThemeMode) => {
    setModeState(newMode);
    localStorage.setItem('duo_mode', newMode);

    if (currentUser?.id && !useAuthStore.getState().isDemoMode) {
      updateProfile(currentUser.id, { mode: newMode }).catch(() => {});
    }
  };

  const toggleMode = () => {
    const next = resolvedMode === 'dark' ? 'light' : 'dark';
    setMode(next);
  };

  const setCustomColor = (role: keyof ThemeColors, hex: string) => {
    if (resolvedMode === 'dark') {
      const updated = { ...customColorsDark, [role]: hex };
      setCustomColorsDark(updated);
      localStorage.setItem('duo_custom_dark', JSON.stringify(updated));
    } else {
      const updated = { ...customColorsLight, [role]: hex };
      setCustomColorsLight(updated);
      localStorage.setItem('duo_custom_light', JSON.stringify(updated));
    }
    if (theme !== 'custom') {
      setThemeState('custom');
      localStorage.setItem('duo_theme', 'custom');
    }
  };

  const setPartnerColor = (isPartnerA: boolean, hex: string) => {
    setCustomColor(isPartnerA ? 'partnerA' : 'partnerB', hex);
    if (currentUser?.id && !useAuthStore.getState().isDemoMode) {
      updateProfile(currentUser.id, { [isPartnerA ? 'partnerAColor' : 'partnerBColor']: hex }).catch(() => {});
    }
  };

  const resetTheme = () => {
    setCustomColorsLight({});
    setCustomColorsDark({});
    localStorage.removeItem('duo_custom_light');
    localStorage.removeItem('duo_custom_dark');
    setTheme('hazard');
    setMode('auto');
  };

  return (
    <ThemeContext.Provider
      value={{
        theme,
        mode,
        resolvedMode,
        currentColors,
        customColorsLight,
        customColorsDark,
        setTheme,
        setMode,
        toggleMode,
        setCustomColor,
        setPartnerColor,
        resetTheme,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
};

