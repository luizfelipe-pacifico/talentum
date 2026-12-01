'use client';

import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { trapFocus } from '@/lib/focus-trap';
import logoDark from '../../icon-talentum-dark.svg';
import { useApp } from '@/components/app-state';
import { Overlays } from '@/components/overlays';
import { NotificationBell } from '@/components/notifications';
import { UpdateNotice } from '@/components/update-notice';
import { LockNowButton } from '@/components/vault-gate';
import { WindowControls, WindowStateClasses } from '@/components/window-controls';
import { NAV, TAB_BAR, THEME_OPTIONS } from '@/lib/demo-data';
import { handleSpatialKey } from '@/lib/spatial-navigation';
import { activeTab as findActiveTab, isActive, pageMeta, tabsFor } from '@/lib/navigation';

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const app = useApp();

  /* Abaixo de 900 px a barra lateral vira gaveta (globals.css). Aqui ficam o
     estado da gaveta e o que o CSS não resolve: rótulos visíveis, foco preso,
     Esc, fechar ao navegar e tirar a gaveta fechada do teclado. */
  const [narrow, setNarrow] = useState(false);
  const [hoverless, setHoverless] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const sidebarRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const media = window.matchMedia('(max-width: 900px)');
    const update = () => setNarrow(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  /* Sem hover (toque, TV), o nome de um item recolhido só existiria no
     `title`, que só aparece ao passar o mouse: o menu fica sempre aberto. */
  useEffect(() => {
    const media = window.matchMedia('(hover: none)');
    const update = () => setHoverless(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  // Modo TV: as setas do controle remoto movem o foco (src/lib/spatial-navigation.ts).
  useEffect(() => {
    if (!app.tv) return;
    window.addEventListener('keydown', handleSpatialKey);
    return () => window.removeEventListener('keydown', handleSpatialKey);
  }, [app.tv]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: closes the drawer whenever the route changes; pathname is the trigger, not a value read inside
  useEffect(() => {
    setNavOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!narrow || !navOpen || !sidebarRef.current) return;
    const release = trapFocus(sidebarRef.current);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setNavOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      release();
    };
  }, [narrow, navOpen]);

  const meta = pageMeta(pathname);
  const tabs = tabsFor(pathname);
  const activeTab = findActiveTab(pathname);
  // A TV é lida a distância, sem ponteiro: conta como tela sem hover.
  const noHover = hoverless || app.tv;
  // Na gaveta os rótulos aparecem sempre; recolher só vale para a barra fixa
  // e para telas com hover, onde o `title` nomeia cada ícone.
  const expanded = !app.collapsed || narrow || noHover;
  const tabBarActive = TAB_BAR.some((item) => isActive(pathname, item.href));

  const title = meta.title;
  const context =
    app.survival && pathname === '/' ? 'Prioridade hoje: quitar a dívida de maior custo' : meta.context;

  return (
    <div className="shell" data-nav={narrow && navOpen ? 'open' : 'closed'} style={{ ['--sidebar-w' as string]: expanded ? '248px' : '76px' }}>
      <aside
        ref={sidebarRef}
        id="navegacao-principal"
        className="sidebar"
        aria-label="Navegação principal"
        inert={narrow && !navOpen}
      >
        {/* A marca é o caminho para o Início: não existe item "Início" na navegação. */}
        <Link
          href="/"
          className="sidebar-brand"
          aria-label="Início do Talentum"
          aria-current={pathname === '/' ? 'page' : undefined}
          title="Início"
        >
          <span className="brand-symbol" aria-hidden="true">
            <Image className="brand-logo" src={logoDark} alt="" priority unoptimized />
          </span>
          {expanded && <span className="sidebar-wordmark">Talentum</span>}
        </Link>

        <button
          type="button"
          className="sidebar-account"
          onClick={() => app.open('conta')}
          aria-label="Conta ativa: Todas as contas"
          title="Conta ativa: Todas as contas"
          aria-haspopup="dialog"
        >
          <i className="bi bi-bank" style={{ fontSize: 15, color: 'var(--amber)', flex: 'none' }} />
          {expanded && (
            <>
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden' }}>
                <span className="sidebar-account-label">Conta ativa</span>
                <span className="sidebar-account-name">Todas as contas</span>
              </span>
              <i className="bi bi-chevron-expand" style={{ fontSize: 12, color: '#b7b2a9', flex: 'none' }} />
            </>
          )}
        </button>

        <nav className="sidebar-nav" aria-label="Áreas do Talentum">
          {NAV.map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className="nav-item"
                aria-label={item.label}
                aria-current={active ? 'page' : undefined}
                title={item.label}
              >
                <span className="nav-mark" aria-hidden="true" />
                <i className={`bi ${item.icon}`} />
                {expanded && <span className="nav-label">{item.label}</span>}
                {item.badge && <span className="nav-badge">{item.badge}</span>}
              </Link>
            );
          })}
        </nav>

        {app.survival && (
          <div className="sidebar-survival">
            <i className="bi bi-shield-exclamation" />
            {expanded && <span>Modo de sobrevivência ativo. Aportes pausados.</span>}
          </div>
        )}

        <button type="button" className="sidebar-import" onClick={app.openImport} aria-label="Importação rápida" title="Importação rápida">
          <i className="bi bi-cloud-arrow-up" />
          {expanded && <span style={{ whiteSpace: 'nowrap' }}>Importação rápida</span>}
        </button>

        <Link href="/configuracoes" className="sidebar-quiet" aria-label="Configurações" title="Configurações">
          <i className="bi bi-gear" />
          {expanded && <span style={{ whiteSpace: 'nowrap' }}>Configurações</span>}
        </Link>

        <button
          type="button"
          className="sidebar-collapse"
          onClick={app.toggleCollapsed}
          aria-label={app.collapsed ? 'Expandir menu' : 'Recolher menu'}
          title={app.collapsed ? 'Expandir menu' : 'Recolher menu'}
        >
          <i className={`bi ${app.collapsed ? 'bi-chevron-double-right' : 'bi-chevron-double-left'}`} />
          {expanded && <span style={{ whiteSpace: 'nowrap' }}>Recolher menu</span>}
        </button>
      </aside>

      {narrow && navOpen && (
        <button type="button" className="nav-scrim" aria-label="Fechar menu" onClick={() => setNavOpen(false)} />
      )}

      <div className="shell-main">
        <WindowStateClasses />
        <header className="topbar">
          <WindowControls position="start" />
          <button
            type="button"
            className="menu-button"
            onClick={() => setNavOpen((open) => !open)}
            aria-label={navOpen ? 'Fechar menu' : 'Abrir menu'}
            aria-expanded={navOpen}
            aria-controls="navegacao-principal"
          >
            <i className="bi bi-list" aria-hidden="true" />
          </button>
          <div className="topbar-heading">
            <h1 className="page-title">{title}</h1>
            <p className="page-context">{context}</p>
          </div>

          <div className="row-tight">
            {/* Ocultar valores, como o olho do Nubank e do Itaú: o rótulo é fixo e
                o estado vai em aria-pressed (src/lib/hide-amounts.ts). */}
            <button
              type="button"
              className="icon-button"
              onClick={app.toggleAmountsHidden}
              aria-pressed={app.amountsHidden}
              aria-label="Ocultar valores"
              title={app.amountsHidden ? 'Valores ocultos. Selecione para mostrar' : 'Ocultar valores'}
            >
              <i className={`bi ${app.amountsHidden ? 'bi-eye-slash' : 'bi-eye'}`} aria-hidden="true" />
            </button>

            {app.offline && (
              <span className="chip chip-info chip-lg">
                <i className="bi bi-wifi-off" />
                Offline — dados financeiros disponíveis
              </span>
            )}

            <button type="button" className="btn btn-sm" onClick={() => app.open('express')} aria-label="Lançar dinheiro">
              <i className="bi bi-cash-coin" style={{ fontSize: 15 }} aria-hidden="true" />
              <span className="btn-label">Lançar dinheiro</span>
            </button>

            <LockNowButton />

            <NotificationBell onOpen={() => app.open('notif')} />

            <label className="theme-select" title="Tema da interface">
              <span className="sr-only">Tema da interface</span>
              <i className={`bi ${THEME_OPTIONS.find((option) => option.value === app.theme)?.icon ?? 'bi-circle-half'}`} />
              <select aria-label="Tema da interface" value={app.theme} onChange={(event) => app.setTheme(event.target.value as typeof app.theme)}>
                {THEME_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.value}</option>)}
              </select>
              <i className="bi bi-chevron-down theme-select-chevron" aria-hidden="true" />
            </label>

            <Link href="/perfil" className="avatar-button" aria-label="Configurar perfil">
              {/* Ícone de pessoa, não iniciais inventadas; sem seta, porque é um link e não um menu.
                  tests/regression/profile-button-placeholder-and-false-menu.test.mjs */}
              <span className="avatar" aria-hidden="true">
                <i className="bi bi-person" />
              </span>
              <span>Configurar perfil</span>
            </Link>

            <WindowControls position="end" />
          </div>
        </header>

        {app.survival && (
          <div role="status" className="survival-banner">
            <i className="bi bi-shield-exclamation" />
            <div style={{ flex: '1 1 320px', minWidth: 0 }}>
              <p style={{ margin: 0, fontSize: 14, lineHeight: '20px', fontWeight: 600 }}>
                Modo de sobrevivência ativo
              </p>
              <p style={{ margin: '2px 0 0', fontSize: 13, lineHeight: '19px' }}>
                Sugestões de aporte ficam pausadas enquanto este modo estiver ativo. Nenhuma dívida foi carregada.
              </p>
            </div>
            <Link href="/extratos/recorrencias" className="btn btn-sm btn-neutral">
              Ver obrigações
            </Link>
          </div>
        )}

        <main className="content">
          {/* Trocar "Ocultar valores" redesenha a tela, para que todo valor já
              mostrado passe de novo pela máscara de formatCents. */}
          <div className="content-inner" key={app.amountsHidden ? 'valores-ocultos' : 'valores-visiveis'}>
            {tabs && (
              <nav className="tabs" aria-label={`Seções de ${meta.title}`}>
                {tabs.map((tab) => (
                  <Link key={tab.href} href={tab.href} aria-current={activeTab === tab.href ? 'page' : undefined}>
                    {tab.label}
                  </Link>
                ))}
              </nav>
            )}
            {children}
          </div>
        </main>

        {/* Celular: barra inferior com as áreas mais usadas e "Mais", que abre
            o menu completo de baixo para cima (Material navigation bar; Apple
            HIG tab bars; apps do Itaú e do Banco do Brasil). */}
        <nav className="tab-bar" aria-label="Áreas mais usadas">
          {TAB_BAR.map((item) => (
            <Link key={item.href} href={item.href} className="tab-bar-item" aria-current={isActive(pathname, item.href) ? 'page' : undefined}>
              <i className={`bi ${item.icon}`} aria-hidden="true" />
              <span>{item.label}</span>
            </Link>
          ))}
          <button
            type="button"
            className="tab-bar-item"
            data-active={!tabBarActive || navOpen ? 'true' : undefined}
            onClick={() => setNavOpen((open) => !open)}
            aria-expanded={navOpen}
            aria-controls="navegacao-principal"
          >
            <i className="bi bi-three-dots" aria-hidden="true" />
            <span>Mais</span>
          </button>
        </nav>
      </div>

      <Overlays key={app.amountsHidden ? 'valores-ocultos' : 'valores-visiveis'} />
      <UpdateNotice />
    </div>
  );
}
