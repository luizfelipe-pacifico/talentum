'use client';

import { applyAmountsHidden, AMOUNTS_KEY, readAmountsHidden } from '@/lib/hide-amounts';
import { applyTvMode, readTvMode, TV_MODE_KEY, type TvMode } from '@/lib/tv-mode';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { setWindowTheme } from '@/lib/window-surface';

export type ThemeMode = 'Claro' | 'Escuro' | 'Sistema';
export type { TvMode };
export type OverlayName = 'notif' | 'express' | 'import' | 'onboarding' | 'conta';

const THEME_KEY = 'talentum:tema';

type AppState = {
  theme: ThemeMode;
  setTheme: (mode: ThemeMode) => void;

  /** "Ocultar valores": troca todo valor em reais por pontos, como nos apps de banco. */
  amountsHidden: boolean;
  toggleAmountsHidden: () => void;

  /** Modo TV: letras para ler a 3 m, margem de segurança e navegação pelas setas. */
  tvMode: TvMode;
  setTvMode: (mode: TvMode) => void;
  tv: boolean;

  survival: boolean;
  toggleSurvival: () => void;
  offline: boolean;
  toggleOffline: () => void;

  contaIndex: number;
  setContaIndex: (index: number) => void;

  collapsed: boolean;
  toggleCollapsed: () => void;

  overlay: OverlayName | null;
  open: (name: OverlayName) => void;
  close: () => void;

  importStep: number;
  setImportStep: (step: number) => void;
  openImport: () => void;
};

const Context = createContext<AppState | null>(null);

function readStoredTheme(): ThemeMode {
  // Claro é o tema padrão do projeto: sem escolha salva, a interface abre clara.
  if (typeof window === 'undefined') return 'Claro';
  try {
    const stored = window.localStorage.getItem(THEME_KEY);
    if (stored === 'Claro' || stored === 'Escuro' || stored === 'Sistema') return stored;
  } catch {
    // Armazenamento indisponível (janela privada, site data bloqueado): usa o padrão.
  }
  return 'Claro';
}

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>('Claro');
  const [amountsHidden, setAmountsHidden] = useState(false);
  const [tvMode, setTvModeState] = useState<TvMode>('Automático');
  const [tv, setTv] = useState(false);
  const [survival, setSurvival] = useState(false);
  const [offline, setOffline] = useState(false);
  const [contaIndex, setContaIndex] = useState(0);
  const [collapsed, setCollapsed] = useState(false);
  const [overlay, setOverlay] = useState<OverlayName | null>(null);
  const [importStep, setImportStep] = useState(1);

  useEffect(() => {
    setThemeState(readStoredTheme());
    setAmountsHidden(readAmountsHidden());
    setTvModeState(readTvMode());
  }, []);

  // Modo TV: liga a classe e recalcula a escala a cada mudança de tamanho.
  useEffect(() => applyTvMode(tvMode, setTv), [tvMode]);

  // Aplica o tema e acompanha a preferência do sistema quando o modo é "Sistema".
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = theme === 'Escuro' || (theme === 'Sistema' && media.matches);
      document.documentElement.classList.toggle('dark', dark);
      // Os botões nativos do Windows acompanham o tema.
      setWindowTheme(dark ? 'dark' : 'light');
    };
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);

  const setTheme = useCallback((mode: ThemeMode) => {
    setThemeState(mode);
    try {
      window.localStorage.setItem(THEME_KEY, mode);
    } catch {
      // Preferência não persiste neste contexto; a sessão atual continua correta.
    }
  }, []);

  const toggleAmountsHidden = useCallback(() => {
    setAmountsHidden((current) => {
      const next = !current;
      // A marca no <html> vem antes do novo render: formatCents a lê ao desenhar.
      applyAmountsHidden(next);
      try {
        window.localStorage.setItem(AMOUNTS_KEY, next ? '1' : '0');
      } catch {
        // Sem armazenamento, a escolha vale só para esta sessão.
      }
      return next;
    });
  }, []);

  const setTvMode = useCallback((mode: TvMode) => {
    setTvModeState(mode);
    try {
      window.localStorage.setItem(TV_MODE_KEY, mode);
    } catch {
      // Sem armazenamento, a escolha vale só para esta sessão.
    }
  }, []);

  const close = useCallback(() => setOverlay(null), []);

  const open = useCallback((name: OverlayName) => setOverlay(name), []);

  const openImport = useCallback(() => {
    setImportStep(1);
    setOverlay('import');
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOverlay(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const value = useMemo<AppState>(
    () => ({
      theme,
      setTheme,
      amountsHidden,
      toggleAmountsHidden,
      tvMode,
      setTvMode,
      tv,
      survival,
      toggleSurvival: () => setSurvival((current) => !current),
      offline,
      toggleOffline: () => setOffline((current) => !current),
      contaIndex,
      setContaIndex,
      collapsed,
      toggleCollapsed: () => setCollapsed((current) => !current),
      overlay,
      open,
      close,
      importStep,
      setImportStep,
      openImport,
    }),
    [theme, setTheme, amountsHidden, toggleAmountsHidden, tvMode, setTvMode, tv, survival, offline, contaIndex, collapsed, overlay, open, close, importStep, openImport],
  );

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useApp() {
  const value = useContext(Context);
  if (!value) throw new Error('useApp precisa estar dentro de AppStateProvider.');
  return value;
}
